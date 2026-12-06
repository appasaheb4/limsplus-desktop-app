import { ApolloClient, from, InMemoryCache } from '@apollo/client';
import { setContext } from '@apollo/client/link/context';
import { onError } from '@apollo/client/link/error';
import { createUploadLink } from 'apollo-upload-client';
import { stores } from '../../core-store';

const { ipcRenderer } = window.require('electron');

const LIMS_LITE_API_BASE_SS_KEY = 'limsplusLiteApiBase';

function apiBase(): string | undefined {
  try {
    const value = sessionStorage.getItem(LIMS_LITE_API_BASE_SS_KEY)?.trim();
    return value ? value.replace(/\/$/, '') : undefined;
  } catch {
    return undefined;
  }
}

/** Same hosts as LIMSPLUS Lite: REACT_APP_API_HOST_* first, then REACT_APP_GRAPHQL_HOST_*. */
function graphqlHost(env: string): string {
  if (env === 'Production') {
    return (
      process.env.REACT_APP_API_HOST_PORD ||
      process.env.REACT_APP_GRAPHQL_HOST_PORD ||
      ''
    );
  }
  return (
    process.env.REACT_APP_API_HOST_LOCAL ||
    process.env.REACT_APP_GRAPHQL_HOST_LOCAL ||
    ''
  );
}

const localApi = apiBase();
const graphqlUri = localApi
  ? `${localApi}/graphql`
  : graphqlHost(process.env.REACT_APP_ENV || 'Local');

if (
  process.env.NODE_ENV === 'development' &&
  !graphqlUri.trim() &&
  !localApi
) {
  console.warn(
    '[Apollo] Missing GraphQL URL — set REACT_APP_GRAPHQL_HOST_LOCAL or REACT_APP_GRAPHQL_HOST_PORD in the repo-root .env',
  );
}

let apiCount = 0;

const customFetch: typeof fetch = async (uri, options) => {
  try {
    apiCount += 1;
    if (!stores.loading()) stores.setLoading(true);
    const response = await fetch(uri, options);
    apiCount -= 1;
    if (apiCount === 0) stores.setLoading(false);
    if (response.status >= 500) {
      throw new Error(`GraphQL upstream HTTP ${response.status}`);
    }
    return response;
  } catch (error) {
    stores.setLoading(false);
    throw error;
  }
};

const authLink = setContext(async (_, { headers }) => {
  const accessToken = await ipcRenderer.invoke(
    'read-integration-platform-access-token',
  );
  if (!accessToken) return { headers };
  return {
    headers: {
      ...headers,
      Authorization: `Bearer ${accessToken}`,
    },
  };
});

const errorLink = onError(({ graphQLErrors, networkError }) => {
  if (graphQLErrors) {
    graphQLErrors.forEach(({ message, extensions }) => {
      const validation = (extensions as { validation?: Record<string, string[]> } | undefined)
        ?.validation;
      const firstKey = validation ? Object.keys(validation)[0] : '';
      alert(firstKey ? validation?.[firstKey]?.[0] : message || 'Something went wrong! Please try again.');
    });
  }
  if (networkError) {
    alert(
      networkError.message === 'Failed to fetch'
        ? 'Backend Server is not responding. Please try again later.'
        : `[Network error]: ${networkError}`,
    );
  }
});

export const client = new ApolloClient({
  link: authLink.concat(
    from([
      errorLink,
      createUploadLink({
        uri: graphqlUri,
        fetch: customFetch,
      }),
    ]),
  ),
  cache: new InMemoryCache(),
});
