import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import {
  SERVICE_CONTACT_URL,
  SERVICE_NAME,
  providerUserAgent,
} from './serviceIdentity.js';
import * as serverIdentity from '../../server/providers/common/userAgent.js';
import { transitUpstreamHeaders } from './transitProxy.js';
import { railUpstreamHeaders } from './railProxy.js';
import { TRANSIT_FEED_REGISTRY } from './transitFeeds.js';
import { RAIL_FEED_REGISTRY } from './railFeeds.js';
import { gbfsUpstreamHeaders } from './gbfsSource.js';
import { WOF_CREDIT, creditsFromMarkup } from './dataCredits.js';
import {
  CCTV_USER_AGENT,
  DIGITRAFFIC_USER,
  KARTVERKET_USER_AGENT,
} from '../../server/providers/cctv/constants.js';
import { cctvUpstreamUserAgent } from '../../server/providers/cctv/media.js';
import { RADIO_USER_AGENT } from '../../server/providers/radio/constants.js';

const CONTACT = 'https://github.com/mischarucquoiberger-collab/mixantir';

test('the app names itself mixantir, with its own repository as the contact', () => {
  assert.equal(SERVICE_NAME, 'mixantir');
  assert.equal(SERVICE_CONTACT_URL, CONTACT);
  assert.equal(
    providerUserAgent('wildlife-sightings'),
    `mixantir-wildlife-sightings-proxy/1.0 (+${CONTACT})`,
  );
});

test('the server side reads the same identity, not a copy of it', () => {
  assert.equal(serverIdentity.SERVICE_NAME, SERVICE_NAME);
  assert.equal(serverIdentity.SERVICE_CONTACT_URL, SERVICE_CONTACT_URL);
  assert.equal(serverIdentity.providerUserAgent, providerUserAgent);
});

test('transit and rail proxies name themselves in their User-Agent', () => {
  assert.equal(
    transitUpstreamHeaders({})['User-Agent'],
    `mixantir-transit-proxy/1.0 (+${CONTACT})`,
  );
  assert.equal(
    railUpstreamHeaders({})['User-Agent'],
    `mixantir-rail-proxy/1.0 (+${CONTACT})`,
  );
});

/** Every value of the identify-yourself headers a feed registry sends. */
function clientNames(registry) {
  const names = new Set();
  for (const feed of registry)
    for (const headers of [feed.headers, feed.staticHeaders])
      for (const header of ['ET-Client-Name', 'Digitraffic-User'])
        if (headers?.[header]) names.add(`${header}: ${headers[header]}`);
  return [...names].sort();
}

test('transit and rail feeds that ask a client to name itself hear mixantir', () => {
  assert.deepEqual(clientNames(TRANSIT_FEED_REGISTRY), [
    'ET-Client-Name: mixantir-transit',
  ]);
  assert.deepEqual(clientNames(RAIL_FEED_REGISTRY), [
    'Digitraffic-User: mixantir/RailLayer',
    'ET-Client-Name: mixantir-rail',
  ]);
});

test("Entur's bike-share feeds hear the bike-share client name", () => {
  assert.deepEqual(gbfsUpstreamHeaders('api.entur.io'), {
    'ET-Client-Name': 'mixantir-bikeshare',
  });
});

test('camera, Digitraffic and radio requests name mixantir', () => {
  assert.equal(CCTV_USER_AGENT, 'mixantir-cctv-proxy/1.0');
  assert.equal(KARTVERKET_USER_AGENT, CCTV_USER_AGENT);
  assert.equal(DIGITRAFFIC_USER, 'mixantir');
  assert.equal(
    cctvUpstreamUserAgent('https://images.example.org/camera/1.jpg'),
    CCTV_USER_AGENT,
  );
  assert.equal(cctvUpstreamUserAgent('not a url'), CCTV_USER_AGENT);
  assert.equal(
    RADIO_USER_AGENT,
    'mixantir/1.0 (Radio Browser directory client)',
  );
});

test("the neighborhood credit links to this repository's attribution file", () => {
  const path = 'src/data/local_data/wof_neighborhoods/ATTRIBUTION.md';
  const link = creditsFromMarkup(WOF_CREDIT.html).find(
    ({ text }) => text === '(sources and licences)',
  );
  assert.equal(link?.href, `${CONTACT}/blob/main/${path}`);
  assert.ok(
    existsSync(new URL(`../../${path}`, import.meta.url)),
    'the linked file is in this repository',
  );
});
