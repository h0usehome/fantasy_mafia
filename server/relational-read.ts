import type { TransactionSql } from 'postgres';
import type { Ability, Lobby, NotificationType, Publication, Result, Standing, Tournament } from '../src/model.ts';
import { defaultNotifications, roleLabels } from '../src/model.ts';
import { emptyState } from './state.ts';
import type { State } from './state.ts';

export const tables = [
  'users', 'admins', 'notification_settings', 'tournament_admins', 'players', 'skills', 'skill_versions',
  'skill_sets', 'skill_set_items', 'tournaments', 'tournament_players', 'tournament_settings', 'tournament_skill_sets',
  'lobbies', 'lobby_settings', 'lobby_members', 'lobby_invites', 'lobby_skill_slots', 'drafts', 'draft_turns',
  'draft_player_picks', 'draft_skill_picks', 'fantasy_teams', 'fantasy_team_players', 'player_skill_assignments', 'shared_skill_assignments',
  'tournament_games', 'player_game_results', 'score_adjustments', 'result_publications', 'lobby_standings',
  'fantasy_player_scores', 'lobby_join_attempts', 'notification_queue', 'notification_logs', 'audit_logs', 'scoring_rules', 'result_imports',
] as const;
export type Table = typeof tables[number];
// Rows at the SQL boundary retain PostgreSQL column names and JSON values.
export type Row = Record<string, any>;
export type Rows = Record<Table, Row[]>;
export const statuses: Record<Lobby['stage'], string> = {
  recruiting: 'waiting', draft: 'player_draft', abilities: 'skill_draft', confirmation: 'team_setup',
  waiting: 'ready', playing: 'active', completed: 'completed',
};
const stages = Object.fromEntries(Object.entries(statuses).map(([key, value]) => [value, key])) as Record<string, Lobby['stage']>;
const date = (value?: string) => value?.slice(0, 10) ?? '';
const same = (rows: Row[], column: string, id: string) => rows.filter(row => row[column] === id);
const first = (rows: Row[], column: string, id: string) => rows.find(row => row[column] === id);

export async function readRows(tx: TransactionSql): Promise<Rows> {
  const rows = await Promise.all(tables.map(async table => {
    const filter = table === 'notification_queue' ? " where status in ('pending', 'processing')"
      : table === 'notification_logs' ? ' where false'
      : table === 'audit_logs' ? ' order by created_at desc limit 200' : '';
    const [row] = await tx.unsafe<{ data: Row[] }[]>("select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) as data from (select * from fantasy_private." + table + filter + ") t");
    return [table, row.data];
  }));
  return Object.fromEntries(rows);
}

export function readAbility(row: Row, skill?: Row): Ability {
  const params = row.parameters;
  const conditions = row.conditions;
  const effect = {
    type: row.effect_type, amount: Number(params.rate ?? params.bonus ?? 0), metric: params.metric,
    roles: conditions.roles, win: conditions.is_win, pu: conditions.pu, guess: conditions.guess_result,
    minJudge: conditions.judge_points_min, testOnly: params.test_only,
  };
  return { id: row.id, skillId: row.skill_id, version: row.version, name: row.name, description: row.description ?? '',
    image: skill?.icon_url ?? '', condition: 'any', key: '', bonus: 0, multiplier: 1, limit: 0, effect };
}

export function readResult(row: Row, game: Row): Result {
  const extra = row.additional_data;
  return { game: game.game_number, gameId: game.id, table: game.table_number, playerId: row.player_id,
    role: row.role ?? '', base: Number(row.base_points), additional: Number(row.bonus_points), penalty: Number(row.penalty_points),
    judge: Number(extra.judge_points ?? 0), lh: Number(extra.lh_points ?? 0), ci: Number(extra.ci_points ?? 0),
    pu: row.flags.pu ?? false, guess: row.flags.guess_result ?? null,
    outcome: row.is_win === null ? null : row.is_win ? 'win' : 'loss', events: {}, flags: row.flags,
    disciplinary: extra.disciplinary_events ?? [], metadata: extra };
}

export function materialize(rows: Rows): State {
  const state = emptyState();
  state.relational = true;
  state.skillSets = {};
  state.publications = [];
  state.tournamentAdmins = {};
  state.deliveries = [];
  state.imports = {};
  for (const row of [...rows.result_imports].sort((a, b) => a.imported_at.localeCompare(b.imported_at) || a.id.localeCompare(b.id))) {
    (state.imports[row.tournament_id] ??= []).push({ id: row.id, file: row.file_name, games: row.games,
      rows: row.rows, time: row.imported_at, actorId: row.imported_by });
  }
  for (const row of rows.users) {
    const role = first(rows.admins, 'user_id', row.id)?.role;
    const manages = same(rows.tournament_admins, 'user_id', row.id).map(item => item.tournament_id as string);
    const preferences = first(rows.notification_settings, 'user_id', row.id);
    state.people[row.id] = {
      id: row.id, telegramId: row.telegram_id == null ? undefined : String(row.telegram_id), authId: row.auth_user_id ?? undefined,
      name: row.display_name, username: row.username ?? undefined, avatar: row.avatar_url ?? undefined,
      role, manages, admin: Boolean(role || manages.length), blocked: row.is_blocked, test: row.is_test, lastSeen: row.last_seen_at,
      notifications: preferences ? { ...defaultNotifications, new_tournament: preferences.new_tournaments, draft_turn: preferences.draft_turn,
        standings_update: preferences.standings_update, final_results: preferences.final_results } : { ...defaultNotifications },
    };
  }
  for (const row of rows.tournament_admins) (state.tournamentAdmins[row.tournament_id] ??= []).push(row.user_id);
  for (const row of rows.players) {
    state.players[row.id] = { id: row.id, nickname: row.nickname, image: row.photo_url ?? '', note: row.note, active: row.is_active };
  }
  for (const row of rows.skill_versions) {
    state.abilities[row.id] = readAbility(row, first(rows.skills, 'id', row.skill_id));
  }
  for (const row of rows.skill_sets) {
    state.skillSets[row.id] = { id: row.id, name: row.name, version: row.version, active: row.is_active, test: row.is_test,
      description: row.description ?? '', items: same(rows.skill_set_items, 'skill_set_id', row.id).map(item => ({
        abilityId: item.skill_version_id, copies: item.available_copies,
      })) };
  }
  for (const row of rows.tournaments.filter(row => row.status !== 'cancelled')) {
    const roster = same(rows.tournament_players, 'tournament_id', row.id).filter(item => item.status === 'active').map(item => ({
      playerId: item.player_id, nickname: item.nickname_override ?? undefined, image: item.photo_override_url ?? undefined,
      note: item.note_override ?? undefined, scoreIds: item.score_player_ids ?? undefined, replacements: item.replacements ?? undefined,
    }));
    const skillSetIds = same(rows.tournament_skill_sets, 'tournament_id', row.id).map(item => item.skill_set_id as string);
    const abilityIds = new Set(skillSetIds.flatMap(id => state.skillSets?.[id].items.map(item => item.abilityId) ?? []));
    const settings = first(rows.tournament_settings, 'tournament_id', row.id);
    const rule = settings ? first(rows.scoring_rules, 'id', settings.scoring_rule_id) : undefined;
    const games = same(rows.tournament_games, 'tournament_id', row.id);
    const tournament: Tournament = {
      id: row.id, name: row.name, description: row.description ?? '', cover: row.cover_url ?? '', start: date(row.starts_at), end: date(row.ends_at),
      size: roster.length, games: row.game_count ?? Math.max(1, ...games.map(game => game.game_number)), roster, skillSetIds,
      abilities: [...abilityIds].map(id => state.abilities[id]), abilityCount: 1, roles: Object.keys(roleLabels), events: [],
      status: row.status === 'active' || row.status === 'completed' ? row.status : 'upcoming',
      draft: row.status === 'draft', test: row.is_test, archived: row.archived, deletedAt: row.deleted_at ?? undefined, scoringRuleId: settings?.scoring_rule_id ?? undefined,
      scoringDefaults: rule?.rules.entry_defaults ? { name: rule.name, ...rule.rules.entry_defaults } : undefined, createdBy: row.created_by ?? undefined,
    };
    state.tournaments[row.id] = tournament;
    const gameById = new Map(games.map(game => [game.id, game]));
    state.results[row.id] = same(rows.player_game_results, 'tournament_id', row.id).map(item => readResult(item, gameById.get(item.game_id)!));
  }
  const memberById = new Map(rows.lobby_members.map(row => [row.id, row.user_id as string]));
  const userOf = (row: Row) => memberById.get(row.member_id)!;
  for (const row of rows.lobbies.filter(row => state.tournaments[row.tournament_id])) {
    const id = row.id;
    const settings = first(rows.lobby_settings, 'lobby_id', id);
    const invite = first(rows.lobby_invites, 'lobby_id', id);
    const drafts = same(rows.drafts, 'lobby_id', id);
    const turns = same(rows.draft_turns, 'lobby_id', id);
    const order = (kind: string) => turns.filter(turn => turn.kind === kind && turn.round_number === 1)
      .sort((a, b) => a.turn_number - b.turn_number).map(userOf);
    const picks = (table: 'draft_player_picks' | 'draft_skill_picks', field: string) => same(rows[table], 'lobby_id', id)
      .sort((a, b) => a.turn_number - b.turn_number).map(item => ({
        userId: userOf(item), itemId: item[field], requestId: item.id, turn: item.turn_revision ?? item.turn_number - 1, time: item.picked_at,
      }));
    const assignments: Lobby['assignments'] = {};
    const players = same(rows.fantasy_team_players, 'lobby_id', id);
    const mode = settings?.bonus_mode ?? 'exclusive';
    const assignmentRows = mode === 'free' ? rows.shared_skill_assignments : rows.player_skill_assignments;
    for (const item of same(assignmentRows, 'lobby_id', id).sort((a, b) => a.assignment_number - b.assignment_number)) {
      const player = players.find(player => player.member_id === item.member_id && player.slot_number === item.player_slot_number);
      if (player) ((assignments[userOf(item)] ??= {})[player.player_id] ??= []).push(item.skill_slot_id);
    }
    const stage = stages[row.status] ?? 'recruiting';
    const members = same(rows.lobby_members, 'lobby_id', id).filter(member => member.status === 'active')
      .sort((a, b) => a.joined_at.localeCompare(b.joined_at));
    state.lobbies[id] = {
      id, tournamentId: row.tournament_id, name: row.name, capacity: row.max_members, stage, cancelled: row.status === 'cancelled', deletedAt: row.deleted_at ?? undefined, mode,
      passwordHash: invite?.password_hash ?? '', inviteActive: invite?.is_active ?? false, inviteExpires: invite?.expires_at ?? undefined,
      allowSpectators: row.allow_spectators, allowReassignment: settings?.allow_skill_reassignment ?? true, resetAt: row.last_test_reset_at ?? undefined,
      createdBy: row.created_by ?? undefined, teamSize: settings?.players_per_team, abilityCount: settings?.skills_per_player, skillSetId: settings?.skill_set_id ?? undefined,
      members: members.map(member => member.user_id),
      ready: members.filter(member => member.is_ready).map(member => member.user_id),
      paused: drafts.some(draft => draft.status === 'paused'), turn: row.turn_revision, playerOrder: order('players'), abilityOrder: order('skills'),
      picks: picks('draft_player_picks', 'player_id'), abilityPicks: picks('draft_skill_picks', 'skill_slot_id'), assignments,
      confirmed: same(rows.fantasy_teams, 'lobby_id', id).filter(team => team.confirmed).map(userOf),
      revealed: ['waiting', 'playing', 'completed'].includes(stage),
      slots: same(rows.lobby_skill_slots, 'lobby_id', id).map(slot => ({ ...state.abilities[slot.skill_version_id],
        id: slot.id, copy: slot.copy_number, versionId: slot.skill_version_id })),
    };
  }
  for (const row of rows.score_adjustments.filter(row => !row.revoked_at)) {
    state.adjustments.push({ id: row.id, lobbyId: row.lobby_id, userId: userOf(row), points: Number(row.points),
      reason: row.reason, actorId: row.created_by, time: row.created_at });
  }
  for (const row of rows.result_publications.filter(row => row.status === 'published').sort((a, b) => a.version - b.version)) {
    const publication: Publication = {
      id: row.id, tournamentId: row.tournament_id, version: row.version, actorId: row.published_by, time: row.published_at,
      final: row.is_final, results: row.source_snapshot.results ?? [], standings: {},
    };
    const players = same(rows.fantasy_player_scores, 'publication_id', row.id);
    const rank = same(rows.lobby_standings, 'publication_id', row.id).sort((a, b) => a.position - b.position);
    for (const item of rank) {
      const details = players.filter(score => score.lobby_id === item.lobby_id && score.member_id === item.member_id);
      const standing: Standing = { userId: userOf(item), total: Number(item.total_points), bonus: Number(item.skill_points),
        base: Number(item.base_points), place: item.position, wins: 0, adjustments: [], players: [] };
      standing.players = details.map(score => ({ slot: score.player_id, base: Number(score.base_points), bonus: Number(score.skill_points),
        total: Number(score.total_points), lines: score.calculation_details.lines ?? [] }));
      standing.wins = standing.players.flatMap(player => player.lines).reduce((sum, line) => sum + line.wins, 0);
      standing.adjustments = row.source_snapshot.adjustments?.[item.lobby_id]?.[standing.userId] ?? [];
      (publication.standings[item.lobby_id] ??= []).push(standing);
    }
    state.publications.push(publication);
    state.published[row.tournament_id] = publication.results;
  }
  for (const row of rows.lobby_join_attempts) state.attempts[row.user_id + '/' + row.lobby_id] = row.attempts.map(Date.parse);
  state.outbox = rows.notification_queue.map(row => ({ id: row.id, recipient: row.user_id, lobbyId: row.lobby_id ?? undefined,
    tournamentId: row.tournament_id ?? undefined, kind: row.notification_type as NotificationType, key: row.deduplication_key,
    text: row.payload.text, attempts: row.attempts, due: Date.parse(row.scheduled_at), state: row.status }));
  state.audit = rows.audit_logs.reverse().map(row => ({ id: row.id, time: row.created_at, actorId: row.actor_id, tournamentId: row.tournament_id,
    lobbyId: row.lobby_id, actor: row.details.actor ?? state.people[row.actor_id]?.name ?? 'Система', action: row.action, detail: row.details.detail ?? '' }));
  return state;
}
