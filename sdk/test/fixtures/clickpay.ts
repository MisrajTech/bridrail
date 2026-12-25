// The same answers as PayTabs: it is the same API on another host.
import clickpay from '../../src/connectors/clickpay.ts';
import type { ConformanceFixture } from '../../src/testing/index.ts';
import { paytabsFixture } from '../fixtures.ts';

const { region: _, ...credentials } = paytabsFixture.credentials;
const fixture: ConformanceFixture = { ...paytabsFixture, connector: clickpay, credentials };
export default fixture;
