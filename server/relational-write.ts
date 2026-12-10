import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { TransactionSql } from 'postgres';
import { abilitySequence, playerSequence } from '../src/model.ts';
import type { State } from './state.ts';
import { statuses } from './relational-read.ts';
import type { Row, Rows, Table } from './relational-read.ts';

export function stableId(...parts: string[]) {
  const hex = createHash('sha256').update(JSON.stringify(parts)).digest('hex');
  return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-4' + hex.slice(13, 16) + '-8' + hex.slice(17, 20) + '-' + hex.slice(20, 32);
}
const schema = 'fantasy_private.';
const quote = (column: string) => '"' + column + '"';
const iso = (time: number) => new Date(time).toISOString();
const changed = <T>(current: Record<string, T>, previous: Record<string, T>) => Object.entries(current)
  .filter(([id, item]) => !isDeepStrictEqual(item, previous[id]));
const byId = <T extends { id: string }>(items: T[]) => Object.fromEntries(items.map(item => [item.id, item]));

function saver(tx: TransactionSql) {
  async function save(table: Table, row: Row, keys: string[], update = true) {
    const columns = Object.keys(row);
    const names = columns.map(quote).join(', ');
    const assignments = columns.filter(column => !keys.includes(column)).map(column => quote(column) + ' = excluded.' + quote(column));
    const conflict = update && assignments.length ? 'do update set ' + assignments.join(', ') : 'do nothing';
    await tx.unsafe('insert into ' + schema + table + ' (' + names + ') select ' + names
      + ' from jsonb_populate_record(null::' + schema + table + ', $1::jsonb) on conflict ('
      + keys.map(quote).join(', ') + ') ' + conflict, [tx.json(row)]);
  }
  async function remove(table: Table, keys: Record<string, string | number>) {
    const names = Object.keys(keys);
    await tx.unsafe('delete from ' + schema + table + ' where '
      + names.map((name, index) => quote(name) + ' = $' + (index + 1)).join(' and '), Object.values(keys));
  }
  return { save, remove };
}

export async function persist(tx: TransactionSql, rows: Rows, before: State, after: State) {
  const { save, remove } = saver(tx);
  const audit = after.audit.slice(before.audit.length);
  const actor = audit.at(-1)?.actorId ?? null;
  if (after.removal?.kind === 'lobby') await tx`select fantasy_private.delete_test_lobby(${after.removal.id}, ${after.removal.actorId})`;
  if (after.removal?.kind === 'tournament') await tx`select fantasy_private.delete_test_tournament(${after.removal.id}, ${after.removal.actorId})`;
  for (const [id, user] of changed(after.people, before.people)) {
    const old = before.people[id];
    if (!old || !isDeepStrictEqual([user.name, user.avatar, user.username, user.authId], [old.name, old.avatar, old.username, old.authId])) {
      await save('users', { id, telegram_id: user.telegramId ?? null, is_test: user.test ?? false, auth_user_id: user.authId ?? null,
        username: user.username ?? null, display_name: user.name, avatar_url: user.avatar ?? null, last_seen_at: iso(Date.now()) }, ['id']);
    } else if (user.lastSeen && old.lastSeen !== user.lastSeen) {
      await tx`update fantasy_private.users set last_seen_at = ${user.lastSeen} where id = ${id}`;
    }
    if (user.notifications && !isDeepStrictEqual(user.notifications, old?.notifications)) {
      const pref = user.notifications;
      await save('notification_settings', { user_id: id, new_tournaments: pref.new_tournament, draft_turn: pref.draft_turn,
        standings_update: pref.standings_update, final_results: pref.final_results }, ['user_id']);
    }
  }
  for (const [id, player] of changed(after.players, before.players)) {
    await save('players', { id, nickname: player.nickname, photo_url: player.image || null, note: player.note,
      is_active: player.active ?? true }, ['id']);
  }
  for (const [id, ability] of changed(after.abilities, before.abilities)) {
    if (before.abilities[id]) throw new Error('Existing skill versions are immutable');
    const effect = ability.effect;
    if (!effect || !ability.skillId) throw new Error('Missing skill parameters');
    await save('skills', { id: ability.skillId, name: ability.name, description: ability.description, icon_url: ability.image || null }, ['id']);
    await save('skill_versions', { id, skill_id: ability.skillId, version: ability.version, name: ability.name,
      description: ability.description, effect_type: effect.type, parameters: { test_only: effect.testOnly,
        ...(effect.type === 'fixed_bonus' ? { bonus: effect.amount } : { rate: effect.amount, metric: effect.metric }) },
      conditions: { roles: effect.roles, is_win: effect.win, pu: effect.pu, guess_result: effect.guess, judge_points_min: effect.minJudge } }, ['id'], false);
  }
  for (const [id, set] of changed(after.skillSets ?? {}, before.skillSets ?? {})) {
    await save('skill_sets', { id, name: set.name, description: set.description, version: set.version, is_active: set.active, is_test: set.test ?? false }, ['id']);
    for (const item of set.items) await save('skill_set_items', {
      skill_set_id: id, skill_version_id: item.abilityId, available_copies: item.copies,
    }, ['skill_set_id', 'skill_version_id'], false);
  }
  for (const [id, tournament] of changed(after.tournaments, before.tournaments)) {
    const old = before.tournaments[id];
    if (old && tournament.deletedAt !== old.deletedAt) {
      await tx`update fantasy_private.tournaments set deleted_at = ${tournament.deletedAt ?? null} where id = ${id}`;
      continue;
    }
    await save('tournaments', { id, name: tournament.name, description: tournament.description, starts_at: tournament.start || null,
      ends_at: tournament.end || null, cover_url: tournament.cover || null, status: tournament.draft ? 'draft' : tournament.status,
      archived: tournament.archived ?? false, is_test: tournament.test ?? false, game_count: tournament.games, created_by: tournament.createdBy ?? null }, ['id']);
    if (!isDeepStrictEqual(old?.roster, tournament.roster)) {
      for (const item of old?.roster ?? []) {
        if (!tournament.roster.some(entry => entry.playerId === item.playerId)) {
          await tx`update fantasy_private.tournament_players set status = 'withdrawn' where tournament_id = ${id} and player_id = ${item.playerId}`;
        }
      }
      for (const entry of tournament.roster) {
        const previous = old?.roster.find(item => item.playerId === entry.playerId);
        if (isDeepStrictEqual(previous, entry)) continue;
        await save('tournament_players', { tournament_id: id, player_id: entry.playerId, status: 'active',
          nickname_override: entry.nickname ?? null, photo_override_url: entry.image ?? null,
          note_override: entry.note ?? null, score_player_ids: entry.scoreIds ?? null, replacements: entry.replacements ?? null }, ['tournament_id', 'player_id']);
      }
    }
    for (const setId of old?.skillSetIds ?? []) {
      if (!tournament.skillSetIds?.includes(setId)) await remove('tournament_skill_sets', { tournament_id: id, skill_set_id: setId });
    }
    for (const setId of tournament.skillSetIds ?? []) {
      if (!old?.skillSetIds?.includes(setId)) await save('tournament_skill_sets', { tournament_id: id, skill_set_id: setId }, ['tournament_id', 'skill_set_id']);
    }
    if (!old?.scoringRuleId || old.scoringRuleId !== tournament.scoringRuleId) {
      const ruleId = tournament.scoringRuleId ?? stableId(id, 'scoring');
      const rule = rows.scoring_rules.find(row => row.id === ruleId);
      const version = 1 + Math.max(0, ...rows.scoring_rules.filter(item => item.tournament_id === id).map(item => item.version));
      if (!rule) await save('scoring_rules', { id: ruleId, tournament_id: id, version,
        name: tournament.scoringDefaults?.name ?? 'MafiaFantasy',
        rules: { formula: 'base_points + bonus_points - penalty_points', rank: 'score',
          entry_defaults: tournament.scoringDefaults ? { win: tournament.scoringDefaults.win, loss: tournament.scoringDefaults.loss } : undefined },
        created_by: actor }, ['id'], false);
      await save('tournament_settings', { tournament_id: id, scoring_rule_id: ruleId, results_mode: 'per_game' }, ['tournament_id']);
    }
  }
  for (const [tournamentId, users] of changed(after.tournamentAdmins ?? {}, before.tournamentAdmins ?? {})) {
    const previous = before.tournamentAdmins?.[tournamentId] ?? [];
    for (const userId of previous.filter(id => !users.includes(id))) await remove('tournament_admins', { tournament_id: tournamentId, user_id: userId });
    for (const userId of users.filter(id => !previous.includes(id))) {
      await save('tournament_admins', { tournament_id: tournamentId, user_id: userId, assigned_by: actor }, ['tournament_id', 'user_id']);
    }
  }
  const memberIds = new Map(rows.lobby_members.map(row => [row.lobby_id + '/' + row.user_id, row.id]));
  const memberId = (lobbyId: string, userId: string) => memberIds.get(lobbyId + '/' + userId) as string;
  for (const [id, lobby] of changed(after.lobbies, before.lobbies)) {
    const previous = before.lobbies[id];
    if (previous && lobby.deletedAt !== previous.deletedAt) {
      await tx`update fantasy_private.lobbies set deleted_at = ${lobby.deletedAt ?? null} where id = ${id}`;
      continue;
    }
    const tournament = after.tournaments[lobby.tournamentId];
    await save('lobbies', { id, tournament_id: lobby.tournamentId, name: lobby.name, max_members: lobby.capacity, status: lobby.cancelled ? 'cancelled' : statuses[lobby.stage],
      allow_spectators: lobby.allowSpectators ?? false, created_by: lobby.createdBy ?? null, turn_revision: lobby.turn,
      last_test_reset_at: lobby.resetAt ?? null }, ['id']);
    if (lobby.passwordHash !== previous?.passwordHash || lobby.inviteActive !== previous?.inviteActive) {
      await save('lobby_invites', { lobby_id: id, password_hash: lobby.passwordHash, is_active: lobby.inviteActive ?? true,
        expires_at: lobby.inviteExpires ?? null }, ['lobby_id']);
    }
    if (lobby.teamSize !== undefined && lobby.abilityCount !== undefined) {
      const oldSlots = new Set((previous?.slots ?? []).map(slot => slot.id));
      const nextSlots = new Set((lobby.slots ?? []).map(slot => slot.id));
      for (const slot of oldSlots) if (!nextSlots.has(slot)) await remove('lobby_skill_slots', { id: slot });
      await save('lobby_settings', { lobby_id: id, tournament_id: lobby.tournamentId, skill_set_id: lobby.skillSetId ?? null,
        bonus_mode: lobby.mode, players_per_team: lobby.teamSize, skills_per_player: lobby.abilityCount,
        allow_skill_reassignment: lobby.allowReassignment ?? true }, ['lobby_id']);
      for (const slot of lobby.slots ?? []) if (!oldSlots.has(slot.id)) await save('lobby_skill_slots', {
        id: slot.id, lobby_id: id, skill_set_id: lobby.skillSetId, skill_version_id: slot.versionId, copy_number: slot.copy,
      }, ['id'], false);
    }
    for (const userId of previous?.members ?? []) if (!lobby.members.includes(userId)) {
      const voluntary = audit.some(entry => entry.action === 'leave' && entry.lobbyId === id && entry.actorId === userId);
      await tx`update fantasy_private.lobby_members set status = ${voluntary ? 'left' : 'removed'}, removed_at = now(), is_ready = false
        where id = ${memberId(id, userId)}`;
    }
    for (const userId of lobby.members) {
      const ready = lobby.ready?.includes(userId) ?? false;
      if (previous?.members.includes(userId)) {
        if (ready !== (previous.ready?.includes(userId) ?? false)) {
          await tx`update fantasy_private.lobby_members set is_ready = ${ready} where id = ${memberId(id, userId)}`;
        }
        continue;
      }
      const membership = memberId(id, userId) ?? stableId(id, userId);
      memberIds.set(id + '/' + userId, membership);
      await save('lobby_members', { id: membership, lobby_id: id, user_id: userId, status: 'active', removed_at: null, is_ready: ready,
        joined_at: iso(Date.now()) }, ['id']);
    }
    const lineupsChanged = !isDeepStrictEqual([lobby.assignments, lobby.picks], [previous?.assignments, previous?.picks]);
    const assignmentsTable = lobby.mode === 'free' ? 'shared_skill_assignments' : 'player_skill_assignments';
    if (lineupsChanged) await remove(assignmentsTable, { lobby_id: id });
    const drafts = rows.drafts.filter(row => row.lobby_id === id);
    for (const phase of [
      { kind: 'players', table: 'draft_player_picks', order: playerSequence(lobby, tournament.size),
        picks: lobby.picks, oldPicks: previous?.picks ?? [], stage: 'draft', field: 'player_id' },
      { kind: 'skills', table: 'draft_skill_picks', order: abilitySequence(lobby, tournament.abilityCount),
        picks: lobby.abilityPicks, oldPicks: previous?.abilityPicks ?? [], stage: 'abilities', field: 'skill_slot_id' },
    ] as const) {
      const draft = drafts.find(row => row.kind === phase.kind);
      const draftId = draft?.id ?? stableId(id, phase.kind);
      const oldIds = new Set(phase.oldPicks.map(pick => pick.requestId));
      const nextIds = new Set(phase.picks.map(pick => pick.requestId));
      for (const requestId of oldIds) if (!nextIds.has(requestId)) await remove(phase.table, { id: requestId });
      if (!phase.order.length) {
        if (draft) {
          await remove('draft_turns', { draft_id: draftId });
          await remove('drafts', { id: draftId });
        }
        continue;
      }
      const now = iso(Date.now());
      const complete = phase.picks.length === phase.order.length;
      const status = complete ? 'completed' : lobby.stage === phase.stage ? lobby.paused ? 'paused' : 'active' : 'pending';
      await save('drafts', { id: draftId, lobby_id: id, kind: phase.kind, current_turn: phase.picks.length + 1, status,
        revision: lobby.turn, started_at: draft?.started_at ?? now, paused_at: status === 'paused' ? draft?.paused_at ?? now : null,
        completed_at: complete ? draft?.completed_at ?? now : null }, ['id']);
      const oldTurns = rows.draft_turns.filter(row => row.draft_id === draftId);
      for (const turn of oldTurns) if (turn.turn_number > phase.order.length) {
        await remove('draft_turns', { draft_id: draftId, turn_number: turn.turn_number });
      }
      for (let i = 0; i < phase.order.length; i++) {
        const member = memberId(id, phase.order[i]);
        const completedAt = phase.picks[i]?.time ?? null;
        const old = oldTurns.find(turn => turn.turn_number === i + 1);
        if (old?.member_id !== member || Date.parse(old?.completed_at ?? '') !== Date.parse(completedAt ?? '') &&
          (old?.completed_at || completedAt)) {
          await save('draft_turns', { draft_id: draftId, lobby_id: id, member_id: member, kind: phase.kind,
            turn_number: i + 1, round_number: Math.floor(i / lobby.members.length) + 1, completed_at: completedAt }, ['draft_id', 'turn_number']);
        }
        const pick = phase.picks[i];
        if (pick && !oldIds.has(pick.requestId)) {
          await save(phase.table, { id: pick.requestId, draft_id: draftId, lobby_id: id, member_id: member, kind: phase.kind,
            turn_number: i + 1, turn_revision: pick.turn, picked_at: pick.time, [phase.field]: pick.itemId,
            ...(phase.kind === 'players' ? { tournament_id: lobby.tournamentId } : {}) }, ['id'], false);
        }
      }
    }
    const oldTeams = rows.fantasy_teams.filter(row => row.lobby_id === id);
    const users = lobby.playerOrder.length ? lobby.members : [];
    if (lineupsChanged) await remove('fantasy_team_players', { lobby_id: id });
    for (const old of oldTeams.filter(row => !users.some(userId => row.member_id === memberId(id, userId)))) {
      await tx`update fantasy_private.fantasy_teams set confirmed = false, is_locked = false where lobby_id = ${id} and member_id = ${old.member_id}`;
    }
    for (const userId of users) {
      const member = memberId(id, userId);
      const confirmed = lobby.confirmed.includes(userId);
      const locked = lobby.stage === 'playing' || lobby.stage === 'completed';
      await save('fantasy_teams', { lobby_id: id, member_id: member, confirmed, is_locked: locked }, ['lobby_id', 'member_id']);
      if (!lineupsChanged) continue;
      const picks = lobby.picks.filter(pick => pick.userId === userId);
      for (const [i, pick] of picks.entries()) {
        await save('fantasy_team_players', { lobby_id: id, member_id: member, tournament_id: lobby.tournamentId,
          slot_number: i + 1, player_id: pick.itemId }, ['lobby_id', 'member_id', 'slot_number']);
        const abilities = lobby.assignments[userId]?.[pick.itemId] ?? [];
        for (const [j, skill] of abilities.entries()) {
          await save(assignmentsTable, { lobby_id: id, member_id: member, player_slot_number: i + 1,
            skill_slot_id: skill, assignment_number: j + 1 }, lobby.mode === 'free' ? ['lobby_id', 'member_id', 'skill_slot_id'] : ['lobby_id', 'skill_slot_id']);
        }
      }
    }
  }
  for (const [id, results] of changed(after.results, before.results)) {
    const previous = new Map((before.results[id] ?? []).map(row => [[row.game, row.table ?? 1, row.playerId].join('/'), row]));
    const gameIds = new Map(rows.tournament_games.filter(row => row.tournament_id === id)
      .map(row => [row.game_number + '/' + row.table_number, row.id]));
    const current = new Set(results.map(row => [row.game, row.table ?? 1, row.playerId].join('/')));
    const removed = [...previous].filter(([key]) => !current.has(key)).map(([, row]) => ({
      game_id: gameIds.get(row.game + '/' + (row.table ?? 1))!, player_id: row.playerId,
    }));
    if (removed.length) await tx`delete from fantasy_private.player_game_results r
      using jsonb_to_recordset(${tx.json(removed)}::jsonb) as old(game_id uuid, player_id uuid)
      where r.tournament_id = ${id} and r.game_id = old.game_id and r.player_id = old.player_id`;
    const updates = [];
    for (const result of results) {
      const table = result.table ?? 1;
      const key = result.game + '/' + table;
      if (isDeepStrictEqual(result, previous.get(key + '/' + result.playerId))) continue;
      let gameId = gameIds.get(key);
      if (!gameId) {
        gameId = stableId(id, key);
        gameIds.set(key, gameId);
        await save('tournament_games', { id: gameId, tournament_id: id, game_number: result.game, table_number: table }, ['id'], false);
      }
      updates.push({ tournament_id: id, game_id: gameId, player_id: result.playerId,
        role: result.role || null, is_win: result.outcome === null ? null : result.outcome === 'win', entered_by: actor,
        base_points: result.base, bonus_points: result.additional ?? result.judge, penalty_points: result.penalty ?? 0,
        flags: { ...result.flags, pu: result.pu ?? false, guess_result: result.guess ?? null },
        additional_data: { ...result.metadata, judge_points: result.judge, lh_points: result.lh ?? 0, ci_points: result.ci ?? 0,
          disciplinary_events: result.disciplinary ?? [] } });
    }
    if (updates.length) await tx`insert into fantasy_private.player_game_results
      (tournament_id, game_id, player_id, role, is_win, entered_by, base_points, bonus_points, penalty_points, flags, additional_data)
      select tournament_id, game_id, player_id, role, is_win, entered_by, base_points, bonus_points, penalty_points, flags, additional_data
      from jsonb_populate_recordset(null::fantasy_private.player_game_results, ${tx.json(updates)}::jsonb)
      on conflict (game_id, player_id) do update set role = excluded.role, is_win = excluded.is_win, entered_by = excluded.entered_by,
      base_points = excluded.base_points, bonus_points = excluded.bonus_points, penalty_points = excluded.penalty_points,
      flags = excluded.flags, additional_data = excluded.additional_data`;
  }
  for (const [id, imports] of changed(after.imports ?? {}, before.imports ?? {})) {
    for (const record of imports.slice(before.imports?.[id]?.length ?? 0)) await save('result_imports', {
      id: record.id, tournament_id: id, imported_by: record.actorId, file_name: record.file,
      games: record.games, rows: record.rows, imported_at: record.time,
    }, ['id'], false);
  }
  for (const [, adjustment] of changed(byId(after.adjustments), byId(before.adjustments))) {
    await save('score_adjustments', { id: adjustment.id, lobby_id: adjustment.lobbyId,
      member_id: memberId(adjustment.lobbyId, adjustment.userId), points: adjustment.points, reason: adjustment.reason,
      created_by: adjustment.actorId ?? actor, created_at: adjustment.time ?? iso(Date.now()) }, ['id'], false);
  }
  const priorPublications = new Set(before.publications?.map(item => item.id));
  for (const publication of (after.publications ?? []).filter(item => !priorPublications.has(item.id))) {
    const { id, tournamentId, version, results, standings, actorId, time, final } = publication;
    const ruleId = after.tournaments[tournamentId].scoringRuleId ?? stableId(tournamentId, 'scoring');
    const adjustments = Object.fromEntries(Object.entries(standings).map(([lobbyId, teams]) => [lobbyId,
      Object.fromEntries(teams.map(team => [team.userId, team.adjustments]))]));
    await save('result_publications', { id, tournament_id: tournamentId, scoring_rule_id: ruleId, version, status: 'draft',
      is_final: final, source_snapshot: { results, adjustments } }, ['id'], false);
    for (const [lobbyId, teams] of Object.entries(standings)) for (const team of teams) {
      const keys = { publication_id: id, tournament_id: tournamentId, lobby_id: lobbyId, member_id: memberId(lobbyId, team.userId) };
      await save('lobby_standings', { ...keys, position: team.place, base_points: team.base, skill_points: team.bonus,
        adjustment_points: Number((team.total - (team.base ?? 0) - team.bonus).toFixed(8)), total_points: team.total },
      ['publication_id', 'lobby_id', 'member_id'], false);
      for (const player of team.players) await save('fantasy_player_scores', { ...keys, player_id: player.slot,
        base_points: player.base, skill_points: player.bonus, total_points: player.total,
        calculation_details: { lines: player.lines } }, ['publication_id', 'lobby_id', 'member_id', 'player_id'], false);
    }
    await tx`update fantasy_private.result_publications set status = 'published', published_by = ${actorId}, published_at = ${time} where id = ${id}`;
  }
  for (const key of Object.keys(before.attempts)) if (!after.attempts[key]) {
    const [userId, lobbyId] = key.split('/');
    await remove('lobby_join_attempts', { user_id: userId, lobby_id: lobbyId });
  }
  for (const [key, attempts] of changed(after.attempts, before.attempts)) {
    const [userId, lobbyId] = key.split('/');
    await save('lobby_join_attempts', { user_id: userId, lobby_id: lobbyId, attempts: attempts.map(iso) }, ['user_id', 'lobby_id']);
  }
  const oldNotices = byId(before.outbox);
  for (const [id, notice] of changed(byId(after.outbox), oldNotices)) {
    const previous = oldNotices[id];
    if (previous) {
      await tx`update fantasy_private.notification_queue set status = ${notice.state ?? 'pending'},
        attempts = ${notice.attempts}, scheduled_at = ${iso(notice.due)},
        processing_at = case when ${notice.state ?? 'pending'} = 'processing' then now() else null end,
        sent_at = case when ${notice.state ?? 'pending'} = 'sent' then now() else sent_at end
        where id = ${id}`;
    } else {
      await save('notification_queue', { id, user_id: notice.recipient, tournament_id: notice.tournamentId ?? null, lobby_id: notice.lobbyId ?? null,
        notification_type: notice.kind ?? 'draft_turn', deduplication_key: notice.key ?? id, payload: { text: notice.text },
        attempts: 0, scheduled_at: iso(notice.due) }, ['deduplication_key'], false);
    }
  }
  for (const delivery of after.deliveries ?? []) await save('notification_logs', { notification_id: delivery.id,
    attempt_number: delivery.attempts, is_success: delivery.ok, telegram_message_id: delivery.messageId ?? null,
    error_message: delivery.ok ? null : 'Telegram delivery failed' }, ['notification_id', 'attempt_number'], false);
  for (const entry of audit) await tx`insert into fantasy_private.audit_logs
    (actor_id, tournament_id, lobby_id, entity_type, action, details, created_at)
    values (${entry.actorId ?? null}, ${entry.tournamentId ?? null}, ${entry.lobbyId ?? null}, ${entry.lobbyId ? 'lobby' : entry.tournamentId ? 'tournament' : 'catalog'},
      ${entry.action}, ${tx.json({ actor: entry.actor, detail: entry.detail })}, ${entry.time})`;
}
