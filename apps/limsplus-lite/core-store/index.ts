import React from 'react';
export class Stores {
  private isLoading: boolean;
  localStoragePath: string = '';
  constructor() {
    this.isLoading = false;
  }

  loading() {
    return this.isLoading;
  }
  setLoading(value: boolean) {
    this.isLoading = value;
  }
  updateLocalStoragePath(path: string) {
    this.localStoragePath = path;
  }
}

export const stores = new Stores();
export type StoresType = typeof stores;
export const StoresContext = React.createContext<StoresType>(stores);
export const useStores = () => React.useContext(StoresContext);
