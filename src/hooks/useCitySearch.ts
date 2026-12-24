import { useEffect, useState } from 'react';
import { Commune } from '../types';
import { searchFrenchCommunes } from '../utils/weatherApi';

export function useCitySearch() {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Commune[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [showSearchList, setShowSearchList] = useState(false);
  /** Outcome of the last completed search; null while typing or searching. */
  const [searchOutcome, setSearchOutcome] = useState<'found' | 'empty' | 'error' | null>(null);

  useEffect(() => {
    setSearchOutcome(null);
    let stale = false; // a slow answer must not overwrite a newer query's
    if (searchQuery.trim().length < 2) {
      setSearchResults([]);
      return;
    }
    const delay = setTimeout(async () => {
      setIsSearching(true);
      try {
        const results = await searchFrenchCommunes(searchQuery);
        if (stale) return;
        setSearchResults(results);
        setSearchOutcome(results.length > 0 ? 'found' : 'empty');
      } catch (err) {
        if (stale) return;
        console.error(err);
        setSearchResults([]);
        setSearchOutcome('error');
      } finally {
        if (!stale) setIsSearching(false);
      }
    }, 400);
    return () => { stale = true; clearTimeout(delay); };
  }, [searchQuery]);

  return {
    searchQuery, setSearchQuery,
    searchResults, setSearchResults,
    isSearching, searchOutcome,
    showSearchList, setShowSearchList,
  };
}
