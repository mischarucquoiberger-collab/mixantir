- `scripts/sync-jarvis.mjs` no longer reads a clone without the JARVIS folder
  as a touched copy. The JARVIS page is a separate project that is not part
  of this repository; when the source folder does not exist at all, the
  script says so in one sentence and `--check` compares `public/jarvis/` and
  `src/jarvis/snapshot/` with the hashes in `public/jarvis/SNAPSHOT.json`
  alone: exit `4` when every file is as recorded, `1` when a file was
  touched, is missing or was not written by the snapshot. A plain sync then
  writes nothing and exits `2`. A folder that is not the page stays an error,
  and `0`, `3` and `1` keep their meaning where the folder exists. The
  script's tests run every sync through a copy of the script in their
  temporary folder, so a broken guard can no longer write a fixture over the
  app's snapshot, and they check that both snapshot folders are unchanged;
  four guards gained a test (a sibling folder with the same name prefix, an
  `out` outside `public/`, an unknown flag, strays after a plain sync).
  `README.md` now says that the opening's film, its song and the background
  music are not in the repository, what the app does without them and where
  your own files go (local build, #1907).
