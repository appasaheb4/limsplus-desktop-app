import { makeObservable, action, observable, computed } from 'mobx';
import { IntegrationPlatform } from '../src/integration-platform/models';
import { IntegrationPlatformService } from '../src/integration-platform/service';

export class IntegrationPlatformStore {
  integrationPlatform!: IntegrationPlatform;
  constructor() {
    this.integrationPlatform = new IntegrationPlatform({});
    makeObservable<IntegrationPlatformStore, any>(this, {
      integrationPlatform: observable,

      integrationPlatformService: computed,
      updateIntegrationPlatform: action,
    });
  }

  get integrationPlatformService() {
    return new IntegrationPlatformService();
  }

  updateIntegrationPlatform(payload: IntegrationPlatform) {
    this.integrationPlatform = payload;
  }
}
