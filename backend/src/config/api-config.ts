//Subscribed APIS as lowercased
export const APIS = [
  {
    name: 'access-mapper',
    version: '2.2',
  },
  {
    name: 'activedirectory',
    version: '2.0',
  },
  {
    name: 'citizen',
    version: '3.0',
  },
  {
    name: 'employee',
    version: '2.0',
  },
  {
    name: 'templating',
    version: '2.1',
  },
  {
    name: 'supportmanagement',
    version: '19.0',
  },
  {
    name: 'legalentity',
    version: '2.0',
  },
  {
    name: 'relations',
    version: '1.1',
  },
  {
    name: 'casestatus',
    version: '4.3',
  },
  {
    name: 'party',
    version: '2.1',
  },
  {
    name: 'jsonschema',
    version: '1.0',
  },
];

/**
 * Whether errand lists are answered by Support Management's search index instead of its filter
 * endpoint. Off unless a deployment asks for it, because the index of a namespace has to be rebuilt
 * before it holds the errands created ahead of it. The status counts ask the index regardless: its
 * count is the one that divides over a column (`groupBy`), while the filter endpoint's count has no
 * grouping and answers one status group per request.
 */
export const resolveSupportManagementErrandSearch = (configuredValue = process.env.SUPPORTMANAGEMENT_ERRAND_SEARCH): boolean => {
  const value = configuredValue?.trim().toLowerCase() || 'false';
  if (value !== 'true' && value !== 'false') {
    throw new Error(`Unsupported SUPPORTMANAGEMENT_ERRAND_SEARCH "${configuredValue}". Expected true or false`);
  }
  return value === 'true';
};

export function apiServiceName(name: string): string {
  const api = APIS.find(a => a.name === name);
  return api ? `${api.name}/${api.version}` : name;
}
