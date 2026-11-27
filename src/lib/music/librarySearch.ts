import type { LibraryTrack } from "./library";

const normalize = (value: string) => value.normalize("NFKC").toLowerCase().trim().replace(/\s+/gu, " ");
export const musicSearchKey = (value: string) => normalize(value).replace(/(?<=[a-z])\.(?=[a-z]|\p{Script=Han}|\s|$)/gu, "").replace(/\s+/gu, "").replace(/鄧紫棋/gu, "邓紫棋");

export function indexLibraryTrack(track: LibraryTrack) {
  const artists = track.artists.flatMap(name => {
    const normalized = normalize(name);
    const parts = /^([a-z][a-z .'-]*)\s*(\p{Script=Han}+)$/u.exec(normalized);
    return [normalized, ...(parts?.slice(1) ?? [])].map(musicSearchKey);
  });
  const title = musicSearchKey(track.title);
  const album = musicSearchKey(track.album ?? "");
  const file = musicSearchKey((track.canonical_path ?? "").split(/[\\/]/u).pop()?.replace(/\.[^.]+$/u, "") ?? "");
  return { track, title, artists, album, fields: [title, ...artists, album, file] };
}

export type LibraryField = "title" | "artist" | "album";

export function libraryQuery(query: string, field?: LibraryField) {
  const terms = normalize(query).split(/\s+|(?<=\p{Script=Han})(?=[a-z\d])|(?<=[a-z\d])(?=\p{Script=Han})/u)
    .filter(Boolean).map(musicSearchKey);
  return (entry: ReturnType<typeof indexLibraryTrack>) => {
    const fields = field === "artist" ? entry.artists : field ? [entry[field]] : entry.fields;
    return terms.every(term => fields.some(value => value.includes(term)));
  };
}

export function playbackMatches(tracks: LibraryTrack[], title: string, artist?: string) {
  const song = musicSearchKey(title), singer = artist && musicSearchKey(artist);
  const entries = tracks.filter(track => track.availability === "available").map(indexLibraryTrack);
  // Keep the requested artist as a constraint even when the title is incomplete.
  const matching = entries.filter(row => !singer || row.artists.some(name =>
    name === singer || singer.length >= 2 && name.includes(singer)));
  const exact = matching.filter(row => row.title === song);
  if (exact.length) {
    const exactArtist = singer && exact.filter(row => row.artists.includes(singer));
    return (exactArtist && exactArtist.length ? exactArtist : exact).map(row => row.track);
  }
  if (artist && !matching.length) {
    const fullTitle = musicSearchKey(artist + "的" + title);
    return entries.filter(row => row.title === fullTitle).map(row => row.track);
  }
  if (singer && /^(?:歌|歌曲|音乐)$/u.test(song)) return matching.map(row => row.track);
  if (song.length < 2 || /^[\d.]+$/u.test(song)) return [];
  return matching.filter(libraryQuery(title)).map(row => row.track);
}
