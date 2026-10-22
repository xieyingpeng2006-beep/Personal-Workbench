import { expect, it } from "vitest";
import { sortByTitle } from "../src/lib/music/sort";
it("sorts the complete set using pinyin and numeric titles without mutating storage order", () => {
  const songs = ["Zulu", "track 10", "阿", "波", "track 2", "alpha"];
  const sorted = sortByTitle(songs, x => x);
  expect(sorted.indexOf("阿")).toBeLessThan(sorted.indexOf("波"));
  expect(sorted.indexOf("alpha")).toBeLessThan(sorted.indexOf("Zulu"));
  expect(sorted.indexOf("track 2")).toBeLessThan(sorted.indexOf("track 10"));
  expect(sortByTitle(songs, x => x, true)).toEqual([...sorted].reverse());
  expect(songs[0]).toBe("Zulu");
});
