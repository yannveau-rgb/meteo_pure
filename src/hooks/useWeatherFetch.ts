import { useCallback, useEffect, useRef, useState } from 'react';
import { Commune, WeatherData } from '../types';
import { fetchWeatherData } from '../utils/weatherApi';
import { readWeatherCache, writeWeatherCache, isStale, advanceCachedWeather, MAX_AGE_MS } from '../utils/weatherCache';

const REFRESH_MS = 10 * 60 * 1000;

export function useWeatherFetch(commune: Commune, onBackgroundRefresh?: () => void) {
  const cacheKey = commune?.code || commune?.nom || 'unknown';

  // Hydrate from the last-known-good forecast *during the first render*.
  // Reading it in an effect (as before) meant the very first paint was always
  // the skeleton + a default clear-blue sky, followed a frame later by the
  // real data and a sky crossfade — a visible flash on every launch, even
  // when the answer was sitting in localStorage all along.
  const [initialCache] = useState(() => readWeatherCache(cacheKey));
  const hydratedKeyRef = useRef<string | null>(initialCache ? cacheKey : null);

  const [weather, setWeather] = useState<WeatherData | null>(() => (initialCache ? advanceCachedWeather(initialCache) : null));
  const [loading, setLoading] = useState<boolean>(() => !initialCache);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  /** Timestamp of the data currently displayed — null while it is live. */
  const [staleSince, setStaleSince] = useState<number | null>(
    () => (initialCache && isStale(initialCache.at) ? initialCache.at : null)
  );
  /** True during a silent (no-skeleton) refetch — e.g. switching to a city
   *  whose cache we already painted. `loading` alone can't cover this: it
   *  stays false so the cached content keeps showing, which used to leave
   *  city changes with zero feedback that a fetch was even happening. */
  const [refreshing, setRefreshing] = useState<boolean>(false);

  const lastFetchRef = useRef<number>(0);
  const lastFetchKeyRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const onRefreshRef = useRef(onBackgroundRefresh);
  onRefreshRef.current = onBackgroundRefresh;

  const load = useCallback(async (showSkeleton: boolean) => {
    // Supersede any in-flight request: without this, switching cities quickly
    // let an older response land after a newer one and overwrite it.
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    if (showSkeleton) setLoading(true);
    else setRefreshing(true);
    setErrorMsg(null);
    try {
      const data = await fetchWeatherData(commune, controller.signal);
      if (controller.signal.aborted) return;
      setWeather(data);
      setStaleSince(null);
      lastFetchRef.current = Date.now();
      lastFetchKeyRef.current = cacheKey;
      writeWeatherCache(cacheKey, data);
    } catch (err) {
      if (controller.signal.aborted || (err as any)?.name === 'AbortError') return;
      console.error(err);
      // A cached forecast already on screen is far better than an error page;
      // only surface the error when we have nothing at all to show.
      const cached = readWeatherCache(cacheKey);
      if (cached) {
        setWeather(advanceCachedWeather(cached));
        setStaleSince(cached.at);
      } else if (lastFetchKeyRef.current === cacheKey && Date.now() - lastFetchRef.current < MAX_AGE_MS) {
        // No storage (private mode): the copy on screen is still recent enough.
        setStaleSince(lastFetchRef.current);
      } else {
        // Nothing usable left (first load, other city, data older than 3 h): the
        // forecast still in memory would be passed off as current.
        setWeather(null);
        setErrorMsg('Impossible de charger les prévisions. Vérifiez votre connexion.');
      }
    } finally {
      if (!controller.signal.aborted) {
        if (showSkeleton) setLoading(false);
        else setRefreshing(false);
      }
    }
  }, [commune, cacheKey]);

  useEffect(() => {
    // Paint last-known-good instantly, then revalidate (stale-while-revalidate).
    if (hydratedKeyRef.current === cacheKey) {
      // Already painted from cache during the first render — just revalidate.
      hydratedKeyRef.current = null;
      load(false);
    } else {
      hydratedKeyRef.current = null;
      const cached = readWeatherCache(cacheKey);
      if (cached) {
        setWeather(advanceCachedWeather(cached));
        setStaleSince(isStale(cached.at) ? cached.at : null);
        setLoading(false);
        load(false);
      } else {
        load(true);
      }
    }

    const interval = setInterval(() => {
      // A backgrounded tab used to keep firing 3 API calls every 10 minutes
      // for hours on end. Refresh happens on return instead.
      if (document.hidden) return;
      load(false);
      onRefreshRef.current?.();
    }, REFRESH_MS);

    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastFetchRef.current >= REFRESH_MS) {
        load(false);
        onRefreshRef.current?.();
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
      abortRef.current?.abort();
    };
  }, [cacheKey, load]);

  /** "Réessayer": keeps whatever is on screen, shows the skeleton otherwise. */
  const retry = useCallback(() => load(!weather), [load, weather]);

  return { weather, setWeather, loading, refreshing, errorMsg, setErrorMsg, staleSince, retry };
}
