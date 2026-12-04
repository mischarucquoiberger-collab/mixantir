/**
 * The app's name and contact for every request a provider sends to an outside
 * service. The values live in src/data/serviceIdentity.js, which the browser
 * code shares, so the server and the data proxies can never name the app
 * differently.
 */
export {
  SERVICE_CONTACT_URL,
  SERVICE_NAME,
  providerUserAgent,
} from '../../../src/data/serviceIdentity.js';
