- The app now names itself to the outside services it asks. Every
  User-Agent, Referer and client-name header that said God's Eye View and
  gave that project's repository as the contact now says `mixantir` and
  gives https://github.com/mischarucquoiberger-collab/mixantir: for example
  `mixantir-transit-proxy/1.0 (+https://github.com/mischarucquoiberger-collab/mixantir)`,
  `mixantir-cctv-proxy/1.0`, `ET-Client-Name: mixantir-transit`,
  `mixantir-rail` and `mixantir-bikeshare`, `Digitraffic-User: mixantir` and
  `mixantir/RailLayer`, and the bike-share `Client-Identifier: mixantir`. The
  name and the address are written once, in `src/data/serviceIdentity.js`,
  which the server reads through `server/providers/common/userAgent.js`, and
  the two build scripts that fetch (`build-rail-paths`,
  `build-wikidata-cities`) use them too. A new test reads the server, app,
  script and build code and fails when the original's address or one of its
  `gods-eye-view` product tokens comes back in a request; the MCP server's
  id, the package name, stored keys, cache folders, environment variables
  and the welcome card's credit to God's Eye View are unchanged. The
  neighborhood credit's "sources and licences" link now opens this
  repository's copy of the attribution file, and the Mac app's package names
  "Mixantir contributors" as its author; its About text still credits God's
  Eye View (local build, #1912).
