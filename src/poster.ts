import { imageSrc } from './api.ts';
import type { LobbyView } from './model.ts';

async function loadImage(url: string) {
  if (!url) return null;
  const image = new Image();
  image.src = imageSrc(url);
  try { await image.decode(); return image; } catch { return null; }
}
export async function createPoster(view: LobbyView, userId: string) {
  const { lobby, tournament, players, standings, abilities, people } = view;
  const team = lobby.picks.filter(pick => pick.userId === userId);
  const score = standings.find(row => row.userId === userId);
  const person = people.find(item => item.id === userId);
  const columns = team.length === 1 ? 1 : Math.min(3, team.length);
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  const cover = await loadImage(tournament.cover);
  const coverHeight = cover ? 230 : 0;
  canvas.height = coverHeight + 330 + Math.ceil(team.length / columns) * 462;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Браузер не поддерживает создание постера');
  context.fillStyle = '#141013';
  context.fillRect(0, 0, canvas.width, canvas.height);
  if (cover) {
    context.save();
    context.beginPath();
    context.rect(0, 0, 1080, coverHeight);
    context.clip();
    const scale = Math.max(1080 / cover.width, coverHeight / cover.height);
    const width = cover.width * scale, height = cover.height * scale;
    context.drawImage(cover, (1080 - width) / 2, (coverHeight - height) / 2, width, height);
    context.restore();
  }
  context.translate(0, coverHeight);
  context.fillStyle = '#f1a1a4';
  context.font = 'bold 28px system-ui';
  context.fillText('MAFIA / FANTASY', 52, 62);
  context.fillStyle = '#f6efed';
  context.font = 'bold 54px system-ui';
  context.fillText(tournament.name, 52, 142, 970);
  context.font = '28px system-ui';
  context.fillText((person?.name ?? 'Команда') + '  /  ' + lobby.name + (score && view.publishedGames ? '  /  ' + score.place + ' место  /  ' + score.total + ' баллов' : ''), 52, 208, 970);
  const width = Math.floor((980 - (columns - 1) * 16) / columns);
  const roster = team.map(pick => players.find(player => player.slot === pick.itemId)!);
  const photos = await Promise.all(roster.map(player => loadImage(player.image)));
  roster.forEach((player, i) => {
    const x = 50 + (i % columns) * (width + 16);
    const y = 254 + Math.floor(i / columns) * 462;
    const photo = photos[i];
    context.fillStyle = '#2a2024';
    context.fillRect(x, y, width, 444);
    if (photo) {
      const scale = Math.max(width / photo.width, 270 / photo.height);
      const sw = width / scale, sh = 270 / scale;
      context.drawImage(photo, (photo.width - sw) / 2, (photo.height - sh) / 2, sw, sh, x, y, width, 270);
    }
    context.fillStyle = '#f6efed';
    context.font = 'bold 32px system-ui';
    context.fillText(player.nickname, x + 16, y + 308, width - 32);
    context.fillStyle = '#f2cccc';
    context.font = '20px system-ui';
    const names = (lobby.assignments[userId]?.[player.slot] ?? []).map(id => abilities.find(item => item.id === id)?.name).filter(Boolean);
    names.forEach((name, j) => context.fillText(name!, x + 16, y + 343 + j * 26, width - 32));
  });
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Не удалось сохранить постер');
  return new File([blob], 'mafia-fantasy-' + lobby.id + '.png', { type: 'image/png' });
}
