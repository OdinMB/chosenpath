import { useState, useCallback, useMemo } from "react";
import { TemplateMetadata } from "core/types";
import {
  LibraryFilters,
  TurnsBandId,
  filterTemplates,
  libraryFilterParams,
  tagsInTemplates,
} from "../utils/libraryFilters";

interface UseLibraryBrowserProps {
  templates: TemplateMetadata[];
  initialTags: string[];
  initialPlayerCount: number | null;
  initialQuery: string;
  initialTurns: TurnsBandId | null;
}

export function useLibraryBrowser({
  templates,
  initialTags,
  initialPlayerCount,
  initialQuery,
  initialTurns,
}: UseLibraryBrowserProps) {
  const [filteredTemplates, setFilteredTemplates] =
    useState<TemplateMetadata[]>(templates);
  const [showFilters, setShowFilters] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    if (window.matchMedia) {
      return window.matchMedia("(min-width: 768px)").matches;
    }
    return window.innerWidth >= 768;
  });

  const validTags = useMemo(() => tagsInTemplates(templates), [templates]);

  // Get all available player counts from templates
  const getAvailablePlayerCounts = useCallback(() => {
    if (!templates || templates.length === 0) {
      return Array.from({ length: 10 }, (_, i) => i + 1);
    }

    const playerCounts = new Set<number>();
    templates.forEach((template) => {
      for (
        let count = template.playerCountMin;
        count <= template.playerCountMax;
        count++
      ) {
        playerCounts.add(count);
      }
    });
    return Array.from(playerCounts).sort((a, b) => a - b);
  }, [templates]);

  // Filter initialTags to only include valid tags that exist in templates
  const [selectedTags, setSelectedTags] = useState<string[]>(() =>
    (initialTags || []).filter((tag) => validTags.has(tag))
  );

  const [playerCountFilter, setPlayerCountFilter] = useState<number | null>(
    initialPlayerCount
  );
  const [searchQuery, setSearchQuery] = useState<string>(initialQuery);
  const [turnsFilter, setTurnsFilter] = useState<TurnsBandId | null>(
    initialTurns
  );

  // Only tags that exist in templates count, in the results and in the URL
  const filters = useMemo<LibraryFilters>(
    () => ({
      players: playerCountFilter,
      tags: selectedTags.filter((tag) => validTags.has(tag)),
      query: searchQuery,
      turns: turnsFilter,
    }),
    [playerCountFilter, selectedTags, validTags, searchQuery, turnsFilter]
  );

  // Apply filters to templates and keep the URL in step with them
  const applyFilters = useCallback(() => {
    setFilteredTemplates(filterTemplates(templates, filters));

    const params = libraryFilterParams(filters).toString();
    const newUrl = params
      ? `${window.location.pathname}?${params}`
      : window.location.pathname;
    window.history.replaceState({}, "", newUrl);
  }, [templates, filters]);

  // Handle tag toggle
  const handleTagToggle = useCallback((tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  }, []);

  // Clear all filters; the effect that applies them clears the URL
  const clearFilters = useCallback(() => {
    setPlayerCountFilter(null);
    setSelectedTags([]);
    setSearchQuery("");
    setTurnsFilter(null);
  }, []);

  const clearSearch = useCallback(() => setSearchQuery(""), []);

  // Toggle filter visibility
  const toggleShowFilters = useCallback(() => {
    setShowFilters((prev) => !prev);
  }, []);

  return {
    filteredTemplates,
    showFilters,
    filters,
    playerCountFilter,
    selectedTags,
    searchQuery,
    turnsFilter,
    setPlayerCountFilter,
    setSearchQuery,
    setTurnsFilter,
    handleTagToggle,
    clearFilters,
    clearSearch,
    toggleShowFilters,
    getAvailablePlayerCounts,
    applyFilters,
  };
}
