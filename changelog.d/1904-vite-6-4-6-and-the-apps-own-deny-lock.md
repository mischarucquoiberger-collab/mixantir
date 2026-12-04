- Update Vite to 6.4.6 for GHSA-8g5g-mxqh-grgj (CVE-2026-118662): Vite 6.4.4
  returned a file its deny list refuses, such as `.env`, once a query was
  appended (`/.env?raw`, `/.env?import&raw`), to any page served from
  `localhost` and to any script in the app's own page. The dev and preview
  servers now also refuse those files themselves, ahead of Vite and of every
  route, right after the Host check (`fsDenyLockPlugin` in `build/vite.js`): a
  request whose path names a file or folder of the deny list answers `403`
  "Blocked request. This path is never served." whatever query or fragment
  hangs on it and however the path is spelled (percent-encoded once or more,
  in another case, with a backslash or dot segments, through `/@fs/` or as an
  absolute-form target), and a path that cannot be decoded is refused. The
  lock compares names the way the disks the app runs on compare them, so
  another spelling of a denied name is refused too. A name that
  begins with a dot is refused as a file and as a folder; a plain name such
  as `ENVIRONMENT` or an ending such as
  `.pem` only as the file, so a dependency's folder named `environment` still
  loads. `server.fs.deny` and the lock are made from one list, `FS_DENY`,
  which now also denies every name that begins with `.env`, such as `.envrc`,
  and the private folders that can lie beside the app at the checkout's root
  (`output/`, `JARVIS/`, `VIDS/`), while the app's own `/jarvis/` files from
  `public/jarvis/` still load; an entry the lock does not know stops the
  server from starting. The lock also lets only the app's own page, a typed
  address or a local tool use the `/__open-in-editor` route, and the dev and
  preview servers no longer answer a page
  on another `localhost` port with CORS headers (`cors: false`). The built
  page, `/@vite/client` and every dependency's own `dist/` still load (local
  build, #1904).
