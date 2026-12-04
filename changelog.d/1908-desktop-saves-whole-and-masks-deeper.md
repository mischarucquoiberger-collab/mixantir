- The Mac app saves its own files (`intro-settings.json`,
  `window-state.json`, `config.json`, `usb-grants.json` and the diagnostics)
  through a new file beside each one, flushed to the disk and renamed over
  it, so a full disk or a crash in the middle of a save keeps the old file
  whole instead of leaving it empty; the Opening Sound switch, the window's
  place and a chosen folder now survive such a save. When the server dies
  of an uncaught error, its key values are masked in the error's cause, its
  inner errors and its nested fields too, and a thrown string or anything
  else that cannot be masked in place is printed masked by the server itself,
  which still ends with code 1. A variable whose name ends in `PASS`,
  `CREDENTIAL(S)` or `KEYS` counts as a key, and the logs hide the password
  of an address such as `rtsp://user:***@host`. `NODE_OPTIONS` and
  `NODE_PATH` from a Terminal start no longer reach the server (local build,
  #1908).
