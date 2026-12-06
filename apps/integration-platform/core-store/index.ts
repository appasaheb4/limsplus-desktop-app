import { IntegrationPlatformStore } from './integrationPlatform.store';

class IntegrationStores {
  integrationPlatformStore: IntegrationPlatformStore;
  private isLoading = false;

  constructor() {
    this.integrationPlatformStore = new IntegrationPlatformStore();
  }

  loading() {
    return this.isLoading;
  }

  setLoading(value: boolean) {
    this.isLoading = value;
  }
}

export const stores = new IntegrationStores();
