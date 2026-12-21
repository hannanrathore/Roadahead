import { useCallback, useEffect, useState } from 'react';
import { isPointInCanada } from '../services/geoUtils';
import type { UserLocationState } from '../types/roadahead';

const INITIAL_STATE: UserLocationState = {
  status: 'idle',
  coordinates: null,
  accuracyMeters: null,
  errorMessage: null,
  updatedAt: null,
  isOutsideCanada: false,
};

export function useUserGeolocation() {
  const [locationState, setLocationState] = useState<UserLocationState>(INITIAL_STATE);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setLocationState((prev) => ({
        ...prev,
        status: 'unavailable',
        errorMessage: 'Geolocation is not supported in this browser.',
      }));
      return;
    }

    if ('permissions' in navigator && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'geolocation' })
        .then((perm) => {
          if (perm.state === 'denied') {
            setLocationState((prev) => ({
              ...prev,
              status: 'denied',
              errorMessage: 'Location access is blocked in your browser settings.',
            }));
          }
        })
        .catch(() => {
          // Permissions API optional across browsers
        });
    }
  }, []);

  const requestLocation = useCallback((): Promise<UserLocationState> => {
    return new Promise((resolve) => {
      if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
        const next: UserLocationState = {
          status: 'unavailable',
          coordinates: null,
          accuracyMeters: null,
          errorMessage: 'Geolocation is not supported in this browser.',
          updatedAt: null,
          isOutsideCanada: false,
        };
        setLocationState(next);
        resolve(next);
        return;
      }

      setLocationState((prev) => ({
        ...prev,
        status: 'requesting',
        errorMessage: null,
      }));

      navigator.geolocation.getCurrentPosition(
        (position) => {
          const coords = {
            lat: position.coords.latitude,
            lng: position.coords.longitude,
          };
          const inCanada = isPointInCanada(coords);
          const next: UserLocationState = {
            status: 'granted',
            coordinates: coords,
            accuracyMeters: position.coords.accuracy,
            errorMessage: null,
            updatedAt: new Date().toISOString(),
            isOutsideCanada: !inCanada,
          };
          setLocationState(next);
          resolve(next);
        },
        (err) => {
          let status: UserLocationState['status'] = 'error';
          let errorMessage = 'Unable to determine your current location.';
          if (err.code === err.PERMISSION_DENIED) {
            status = 'denied';
            errorMessage =
              'Location permission was denied. You can still browse any province or plan a route manually.';
          } else if (err.code === err.POSITION_UNAVAILABLE) {
            errorMessage = 'Location signal is currently unavailable.';
          } else if (err.code === err.TIMEOUT) {
            errorMessage = 'Location request timed out. Please try again.';
          }

          const next: UserLocationState = {
            status,
            coordinates: null,
            accuracyMeters: null,
            errorMessage,
            updatedAt: null,
          };
          setLocationState(next);
          resolve(next);
        },
        {
          enableHighAccuracy: true,
          timeout: 12000,
          maximumAge: 30000,
        }
      );
    });
  }, []);

  return {
    locationState,
    requestLocation,
  };
}
