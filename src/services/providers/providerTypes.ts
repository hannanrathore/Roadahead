import type {
  BoundingBox,
  GeoPoint,
  ProviderStatus,
  ServiceQueryOptions,
  ServiceQueryResult,
} from '../../types/roadahead';

export interface IHighwayServiceProvider {
  readonly id: string;
  readonly name: string;

  fetchInBounds(bounds: BoundingBox, options?: ServiceQueryOptions): Promise<ServiceQueryResult>;

  fetchAlongRoute(
    routePoints: GeoPoint[],
    options?: ServiceQueryOptions
  ): Promise<ServiceQueryResult>;

  getProviderStatus(): Promise<ProviderStatus>;
}
