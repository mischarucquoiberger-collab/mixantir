- A camera catalog that has been told to stop no longer writes into its
  cache folder. A pack list download still running when the server closed
  (or when a restart replaced the catalog) used to save its result when it
  answered, after the close had already reported that the saved lists' file
  work was done, so it could recreate a cache folder its owner had just
  removed. Stopping the catalog now also stops new saved-list writes: a list
  that arrives later is kept in memory only, and writes queued before the
  stop still finish and are waited for, as before. The camera catalog tests
  now stop each catalog and wait for its writes before they remove their
  temporary folder; under heavy load they had sometimes failed while
  removing it with "Directory not empty" (local build, #1913).
