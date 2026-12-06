import Axios, { AxiosInstance, AxiosRequestConfig, AxiosResponse } from 'axios';
import { stores } from '../../core-store';

const LIMS_LITE_API_BASE_SS_KEY = 'limsplusLiteApiBase';

function normalizeBaseUrl(value: string | undefined): string {
  return String(value || '')
    .trim()
    .replace(/\/+$/, '');
}

function apiBase(): string | undefined {
  try {
    const value = sessionStorage.getItem(LIMS_LITE_API_BASE_SS_KEY)?.trim();
    return value ? value.replace(/\/$/, '') : undefined;
  } catch {
    return undefined;
  }
}

function getBaseUrl(env: string): string {
  const localApi = apiBase();
  if (localApi) return `${localApi}/api`;
  if (env === 'Production') return process.env.REACT_APP_REST_API_HOST_PORD || '';
  return process.env.REACT_APP_REST_API_HOST_LOCAL || '';
}

function rejectReadably(prefix: string, error: unknown): Promise<never> {
  if (Axios.isAxiosError(error)) {
    const data = error.response?.data;
    let extracted: string | null = null;
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      const message = (data as { message?: unknown }).message;
      if (typeof message === 'string') extracted = message;
    }
    if (extracted === null && typeof data === 'string') extracted = data;
    return Promise.reject(
      new Error(extracted || error.message || prefix || `HTTP ${error.response?.status ?? '?'}`),
    );
  }
  if (error instanceof Error) return Promise.reject(error);
  return Promise.reject(new Error(typeof error === 'string' ? error : `${prefix}: ${JSON.stringify(error)}`));
}

const headers: Readonly<Record<string, string>> = {
  Accept: 'application/json',
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': '*',
};

class IntegrationRestClient {
  private instance: AxiosInstance | null = null;

  constructor(private baseURL: string) {}

  private get http(): AxiosInstance {
    if (this.instance) return this.instance;
    const http = Axios.create({
      baseURL: this.baseURL,
      headers:
        normalizeBaseUrl(this.baseURL) !==
        normalizeBaseUrl(process.env.REACT_APP_REST_API_HOST_PORD)
          ? { ...headers }
          : {},
      timeout: 1000 * 40,
    });
    http.interceptors.request.use(
      (config) => {
        stores.setLoading(true);
        return config;
      },
      (error) => {
        stores.setLoading(false);
        return rejectReadably('Request error', error);
      },
    );
    http.interceptors.response.use(
      (response) => {
        stores.setLoading(false);
        return response;
      },
      (error) => {
        stores.setLoading(false);
        if (Axios.isCancel(error)) return Promise.reject(new Error('Request cancelled'));
        return rejectReadably('Request failed', error);
      },
    );
    this.instance = http;
    return http;
  }

  post<T = unknown, R = AxiosResponse<T>>(
    url: string,
    data?: T,
    config?: AxiosRequestConfig,
  ): Promise<R> {
    return this.http.post<T, R>(url, data, config);
  }
}

export const service = new IntegrationRestClient(
  getBaseUrl(process.env.REACT_APP_ENV || 'Local'),
);
