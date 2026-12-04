- Jarvis's conversation is now loaded apart from the app, with one `import()`
  in `src/jarvis/start.js` that starts with the page and is waited for at the
  mark. None of the page's plain imports reaches `src/jarvis/snapshot/` any
  more (a new test walks them from `src/main.js`), so one of his modules that
  throws while it loads, or is missing, no longer leaves the app on its
  loading screen: the globe loads, the old bar comes back whole and answers
  with his voice, and "Jarvis could not start his conversation. The old bar
  is here instead." shows once he is docked. A load that has not answered
  two seconds after the mark ends the same way. A healthy start mounts the
  talk at the same moment as before (measured within 25 ms over five
  starts). A mount that throws halfway now undoes what it did, so no key
  listener of a talk that is not there takes "/" or Cmd+K from the old bar
  (local build, #1906).
- His arrival belongs to a start of the app, not to a load of the page. Once
  his first arrival in a window has ended, the window's `sessionStorage`
  keeps `mixantir:jarvis-arrived:v1`, and a later load in that window (a
  reload after a crash, the dev server's reload, Cmd+R) brings him back
  docked at once: no entrance, no veil, no greeting asked, spoken or
  written, and the music is set to its quiet bed at once instead of at the
  mark. A new window, a new tab and a new start of the app play the whole
  arrival as before, and so does a browser that refuses storage (local
  build, #1906).
- Without the OpenAI key, a question to Jarvis is answered on the page with
  "Jarvis needs the OpenAI key." and nothing is sent: the status the page
  already has (`brain` not ready, its note "key not set") decides it, so the
  console no longer shows a 503 for each question. A status that is unknown
  or ready, or the Gemini chat, asks as before (local build, #1906).
- A new orb frame owed while the page is hidden is no longer built in a page
  nobody sees: it waits until the page is shown again, then its wait runs
  once more and one frame is made (local build, #1906).
- German: "Voice off" reads "Stimme aus", like "Stimme an" (local build,
  #1906).
