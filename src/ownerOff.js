/**
 * Three things this app keeps off the screen. Nothing was deleted: set a
 * switch to true and the thing is back as it was.
 *
 * KEY_CHIP_ENABLED: the POWER UP chip in the bottom-right corner, with its
 * count of keys still waiting. While it is false the chip never shows; the
 * key dialog still opens from the command list (its Provider Settings row,
 * there whatever this switch says) and with ?setup=1.
 *
 * AUTHORING_ENABLED: the scene Authoring panel (the film button on the left
 * rail), with the command row and the typed phrases that open it. While it
 * is false the panel is not offered, so its rail button is not drawn.
 *
 * AUTHOR_LINKS_ENABLED: the last section of the welcome card, with the link
 * cards to the channels and sites of the project this app is based on. While
 * it is false the section is not drawn. The licence notice is not part of
 * this switch and stays where the licence asks for it.
 */
export const KEY_CHIP_ENABLED = false;
export const AUTHORING_ENABLED = false;
export const AUTHOR_LINKS_ENABLED = false;

let forcedChip = null;

/** Whether the POWER UP chip may show while keys are missing. */
export function keyChipEnabled() {
  return forcedChip ?? KEY_CHIP_ENABLED;
}

/**
 * Test seam: force the chip on (true) or off (false); anything else goes
 * back to KEY_CHIP_ENABLED.
 * @param {boolean|null} value
 */
export function setKeyChipEnabledForTests(value) {
  forcedChip = typeof value === 'boolean' ? value : null;
}
