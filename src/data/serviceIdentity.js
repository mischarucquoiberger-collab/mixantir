/**
 * How this app names itself to the outside services it asks for data.
 *
 * Many open services ask each client to say who it is, in a User-Agent with a
 * contact address, a Referer, or a header of their own such as ET-Client-Name
 * or Digitraffic-User, so that they can count, rate-limit or write to whoever
 * runs it. Every such header the server, the data proxies and the build
 * scripts send is built from the two values here, so the app always appears
 * under its own name and with its own repository as the contact.
 *
 * The server imports this module too (through
 * server/providers/common/userAgent.js), so there is one copy for both sides.
 * The npm package name, the MCP server's id, stored keys, cache folders and
 * environment variable names are separate names and do not come from here.
 */

/** The app's name as outside services see it. */
export const SERVICE_NAME = 'mixantir';

/** Where a service can read about the app and reach the people who run it. */
export const SERVICE_CONTACT_URL =
  'https://github.com/mischarucquoiberger-collab/mixantir';

/**
 * The User-Agent of one proxy route: `mixantir-<name>-proxy/1.0 (+<contact>)`.
 * @param {string} name the route's short name, such as 'transit'
 * @returns {string}
 */
export function providerUserAgent(name) {
  return `${SERVICE_NAME}-${name}-proxy/1.0 (+${SERVICE_CONTACT_URL})`;
}
