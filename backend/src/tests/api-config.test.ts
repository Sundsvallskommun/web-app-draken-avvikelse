import { APIS, apiServiceName, resolveSupportManagementErrandSearch } from '@/config/api-config';

const configuredVersions = new Map(APIS.map(({ name, version }) => [name, version]));

describe('apiServiceName', () => {
  it('routes Support Management to its one configured version', () => {
    expect(apiServiceName('supportmanagement')).toBe(`supportmanagement/${configuredVersions.get('supportmanagement')}`);
  });

  it('keeps regular configured and unknown service names unchanged', () => {
    expect(apiServiceName('citizen')).toBe(`citizen/${configuredVersions.get('citizen')}`);
    expect(apiServiceName('unknown-service')).toBe('unknown-service');
  });
});

describe('resolveSupportManagementErrandSearch', () => {
  it('stays on the filter endpoints unless the deployment asks for the search index', () => {
    expect(resolveSupportManagementErrandSearch(undefined)).toBe(false);
    expect(resolveSupportManagementErrandSearch('')).toBe(false);
    expect(resolveSupportManagementErrandSearch('false')).toBe(false);
  });

  it('searches the index when the deployment asks for it', () => {
    expect(resolveSupportManagementErrandSearch('true')).toBe(true);
    expect(resolveSupportManagementErrandSearch(' TRUE ')).toBe(true);
  });

  it('rejects a value that is neither true nor false instead of guessing', () => {
    expect(() => resolveSupportManagementErrandSearch('yes')).toThrow('Unsupported SUPPORTMANAGEMENT_ERRAND_SEARCH "yes". Expected true or false');
  });
});
