/*
 * MAL Browser for Sonarr
 *
 * Adds a MyAnimeList-style "seasons" page to Sonarr's side menu.
 * Season data comes from AniList. Shows are matched to TVDB by Sonarr's own
 * lookup, and added through Sonarr's own "Add New Series" page.
 */
(function () {
  'use strict';

  if (window.__malBrowserLoaded) {
    return;
  }

  window.__malBrowserLoaded = true;

  const ROUTE = '/mal-browser';
  const PANEL_ID = 'mal-browser-panel';
  const MENU_ID = 'mal-browser-menu-item';
  const OPEN_CLASS = 'mal-browser-open';
  const CACHE_PREFIX = 'malBrowser.season.';
  const PREFS_KEY = 'malBrowser.prefs';
  // Raise this when QUERY changes, so browsers drop lists saved by older versions
  const CACHE_VERSION = 2;
  const CACHE_MS = 6 * 60 * 60 * 1000;
  const MAX_PAGES = 10;
  const FIRST_YEAR = 1960;
  const SEASONS = ['winter', 'spring', 'summer', 'fall'];

  const FORMATS = {
    tv: { label: 'TV', values: ['TV', 'TV_SHORT'] },
    ona: { label: 'ONA', values: ['ONA'] },
    ova: { label: 'OVA / Special', values: ['OVA', 'SPECIAL'] },
  };

  const SORTS = {
    members: 'Popularity',
    score: 'Score',
    date: 'Start date',
    title: 'Title',
  };

  const QUERY = `
    query ($season: MediaSeason, $year: Int, $page: Int) {
      Page(page: $page, perPage: 50) {
        pageInfo { hasNextPage }
        media(season: $season, seasonYear: $year, type: ANIME, isAdult: false,
              format_in: [TV, TV_SHORT, ONA, OVA, SPECIAL], sort: POPULARITY_DESC) {
          id idMal format status episodes duration genres averageScore popularity source
          title { romaji english }
          startDate { year month day }
          nextAiringEpisode { episode airingAt }
          description(asHtml: false)
          studios(isMain: true) { nodes { name } }
          coverImage { large }
        }
      }
    }`;

  const urlBase = () => (window.Sonarr && window.Sonarr.urlBase) || '';

  const state = {
    season: null,
    year: null,
    shows: [],
    loading: false,
    error: null,
    search: '',
    genre: '',
    ...readPrefs(),
  };

  let requestId = 0;
  let library = { malIds: new Map(), aniListIds: new Map(), titles: new Map() };
  let apiKeyPromise = null;

  // ---------------------------------------------------------------- helpers

  function readPrefs() {
    const defaults = { format: 'tv', sort: 'members', hideAdded: false };

    try {
      const saved = JSON.parse(localStorage.getItem(PREFS_KEY)) || {};

      return {
        format: FORMATS[saved.format] ? saved.format : defaults.format,
        sort: SORTS[saved.sort] ? saved.sort : defaults.sort,
        hideAdded: saved.hideAdded === true,
      };
    } catch (e) {
      return defaults;
    }
  }

  function savePrefs() {
    try {
      const { format, sort, hideAdded } = state;
      localStorage.setItem(
        PREFS_KEY,
        JSON.stringify({ format, sort, hideAdded })
      );
    } catch (e) {
      // Storage can be full or disabled; preferences are optional
    }
  }

  // Text is always set with textContent, never as HTML, because it comes from
  // a third party and this page has full access to Sonarr.
  function el(tag, props, ...children) {
    const node = document.createElement(tag);

    Object.entries(props || {}).forEach(([key, value]) => {
      if (value === undefined || value === null) {
        return;
      }

      if (key.startsWith('on')) {
        node.addEventListener(key.slice(2), value);
      } else if (key in node) {
        node[key] = value;
      } else {
        node.setAttribute(key, value);
      }
    });

    children.flat().forEach((child) => {
      if (child !== null && child !== undefined && child !== false) {
        node.append(child);
      }
    });

    return node;
  }

  function plainText(html) {
    const doc = new DOMParser().parseFromString(
      (html || '').replace(/<br\s*\/?>/gi, '\n'),
      'text/html'
    );

    return doc.body.textContent.replace(/\n{3,}/g, '\n\n').trim();
  }

  function capitalize(value) {
    return value.charAt(0).toUpperCase() + value.slice(1);
  }

  function currentSeason() {
    const now = new Date();

    return {
      season: SEASONS[Math.floor(now.getMonth() / 3)],
      year: now.getFullYear(),
    };
  }

  function shiftSeason({ season, year }, offset) {
    const index = year * 4 + SEASONS.indexOf(season) + offset;

    return { season: SEASONS[index % 4], year: Math.floor(index / 4) };
  }

  function displayTitle(show) {
    return show.title.english || show.title.romaji || 'Untitled';
  }

  // "Some Show 3rd Season Part 2" and "Some Show" are one series on TVDB
  function baseTitle(title) {
    return (title || '')
      .replace(/\b(the\s+)?(final|\d+(st|nd|rd|th))\s+season\b.*$/i, '')
      .replace(/\b(season|part|cour)\s+(\d+|[ivx]+)\b.*$/i, '')
      .replace(/[\s:–-]+$/, '')
      .trim();
  }

  function titleKey(title) {
    return baseTitle(title)
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '');
  }

  // ----------------------------------------------------------------- Sonarr

  function getApiKey() {
    if (!apiKeyPromise) {
      apiKeyPromise = fetch(`${urlBase()}/initialize.json`, {
        credentials: 'same-origin',
      })
        .then((response) => {
          if (!response.ok) {
            throw new Error(`Sonarr returned ${response.status}`);
          }

          return response.json();
        })
        .then((data) => data.apiKey)
        .catch((error) => {
          apiKeyPromise = null;
          throw error;
        });
    }

    return apiKeyPromise;
  }

  async function sonarr(path) {
    const response = await fetch(`${urlBase()}/api/${path}`, {
      headers: { 'X-Api-Key': await getApiKey() },
    });

    if (!response.ok) {
      const error = new Error(`Sonarr returned ${response.status}`);
      error.status = response.status;
      throw error;
    }

    return response.json();
  }

  // Only the v5 API reports MAL and AniList IDs. Sonarr v4 falls back to titles.
  async function loadLibrary() {
    let series;

    try {
      series = await sonarr('v5/series');
    } catch (e) {
      series = await sonarr('v3/series');
    }

    const next = { malIds: new Map(), aniListIds: new Map(), titles: new Map() };

    series.forEach((item) => {
      (item.malIds || []).forEach((id) => next.malIds.set(id, item));
      (item.aniListIds || []).forEach((id) => next.aniListIds.set(id, item));

      [item.title, ...(item.alternateTitles || []).map((t) => t.title)].forEach(
        (title) => {
          const key = titleKey(title);

          if (key) {
            next.titles.set(key, item);
          }
        }
      );
    });

    library = next;
  }

  function findInLibrary(show) {
    return (
      library.aniListIds.get(show.id) ||
      library.malIds.get(show.idMal) ||
      library.titles.get(titleKey(show.title.english)) ||
      library.titles.get(titleKey(show.title.romaji))
    );
  }

  async function lookupSeries(show) {
    const terms = [`anilist:${show.id}`];

    if (show.idMal) {
      terms.push(`mal:${show.idMal}`);
    }

    for (const term of terms) {
      const results = await sonarr(
        `v3/series/lookup?term=${encodeURIComponent(term)}`
      );

      if (results.length) {
        return results[0];
      }
    }

    return null;
  }

  // ---------------------------------------------------------------- AniList

  function readCache(key) {
    try {
      const cached = JSON.parse(localStorage.getItem(CACHE_PREFIX + key));

      return cached &&
        cached.version === CACHE_VERSION &&
        Date.now() - cached.time < CACHE_MS
        ? cached.shows
        : null;
    } catch (e) {
      return null;
    }
  }

  function writeCache(key, shows) {
    try {
      Object.keys(localStorage)
        .filter((k) => k.startsWith(CACHE_PREFIX))
        .filter((k) => !readCache(k.slice(CACHE_PREFIX.length)))
        .forEach((k) => localStorage.removeItem(k));

      localStorage.setItem(
        CACHE_PREFIX + key,
        JSON.stringify({ version: CACHE_VERSION, time: Date.now(), shows })
      );
    } catch (e) {
      // Storage can be full or disabled; the page works without a cache
    }
  }

  async function fetchSeason(season, year) {
    const key = `${year}-${season}`;
    const cached = readCache(key);

    if (cached) {
      return cached;
    }

    const shows = new Map();

    for (let page = 1; page <= MAX_PAGES; page++) {
      const response = await fetch('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: QUERY,
          variables: { season: season.toUpperCase(), year, page },
        }),
      });

      if (response.status === 429) {
        throw new Error('AniList is limiting requests. Try again in a minute.');
      }

      if (!response.ok) {
        throw new Error(`AniList returned ${response.status}.`);
      }

      const { data } = await response.json();

      data.Page.media.forEach((show) => {
        shows.set(show.id, {
          ...show,
          description: plainText(show.description),
        });
      });

      if (!data.Page.pageInfo.hasNextPage) {
        break;
      }
    }

    const result = [...shows.values()];
    writeCache(key, result);

    return result;
  }

  // ------------------------------------------------------------- navigation

  function isOpen() {
    return window.location.pathname.replace(/\/$/, '') === urlBase() + ROUTE;
  }

  // Changes page inside Sonarr without a full reload
  function navigate(path) {
    const index = (window.history.state && window.history.state.idx) || 0;

    window.history.pushState(
      { idx: index + 1, key: `mal${Date.now()}`, usr: null },
      '',
      urlBase() + path
    );
    window.dispatchEvent(
      new PopStateEvent('popstate', { state: window.history.state })
    );
  }

  // A TVDB ID gives exactly one result, so click it to open Sonarr's add dialog.
  // If it never appears, the user is simply left on the search page.
  function openAddDialog(triesLeft = 60) {
    const result = document.querySelector(
      '[class*="AddNewSeriesSearchResult"][class*="underlay"]'
    );

    if (result) {
      result.click();
    } else if (triesLeft && window.location.pathname.endsWith('/add/new')) {
      setTimeout(() => openAddDialog(triesLeft - 1), 250);
    }
  }

  function seasonPath({ season, year }) {
    return `${ROUTE}?season=${season}&year=${year}`;
  }

  function readSeasonFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const season = params.get('season');
    const year = Number(params.get('year'));

    return SEASONS.includes(season) && year >= FIRST_YEAR && year <= 2100
      ? { season, year }
      : currentSeason();
  }

  async function loadSeason() {
    const id = ++requestId;

    state.loading = true;
    state.error = null;
    state.shows = [];
    state.genre = '';
    render();

    const [shows] = await Promise.allSettled([
      fetchSeason(state.season, state.year),
      loadLibrary().catch((error) =>
        console.warn('MAL Browser: could not load the Sonarr library', error)
      ),
    ]);

    if (id !== requestId) {
      return;
    }

    state.loading = false;

    if (shows.status === 'fulfilled') {
      state.shows = shows.value;
    } else {
      state.error = shows.reason.message;
    }

    render();
  }

  // --------------------------------------------------------------- the page

  function visibleShows() {
    const search = state.search.trim().toLowerCase();
    const formats = FORMATS[state.format].values;
    const date = ({ startDate: d }) =>
      (d.year || 9999) * 10000 + (d.month || 99) * 100 + (d.day || 99);

    const compare = {
      members: (a, b) => b.popularity - a.popularity,
      score: (a, b) => (b.averageScore || 0) - (a.averageScore || 0),
      date: (a, b) => date(a) - date(b),
      title: (a, b) => displayTitle(a).localeCompare(displayTitle(b)),
    }[state.sort];

    return state.shows
      .filter((show) => formats.includes(show.format))
      .filter((show) => !state.genre || show.genres.includes(state.genre))
      .filter(
        (show) =>
          !search ||
          [show.title.english, show.title.romaji].some(
            (title) => title && title.toLowerCase().includes(search)
          )
      )
      .filter((show) => !state.hideAdded || !findInLibrary(show))
      .sort(compare);
  }

  function formatDate({ year, month, day }) {
    if (!year) {
      return 'Date TBA';
    }

    return new Date(year, (month || 1) - 1, day || 1).toLocaleDateString(
      undefined,
      {
        year: 'numeric',
        month: month ? 'short' : undefined,
        day: day ? 'numeric' : undefined,
      }
    );
  }

  function airingStatus(show) {
    const next = show.nextAiringEpisode;
    const total = show.episodes;
    const airsAt = next && new Date(next.airingAt * 1000);
    // The season list may have been saved before this episode aired
    const hasAired = airsAt && airsAt <= new Date();
    const upcoming =
      airsAt && !hasAired
        ? `Ep ${next.episode}: ${airsAt.toLocaleDateString(undefined, {
            weekday: 'short',
            month: 'short',
            day: 'numeric',
          })}`
        : null;

    switch (show.status) {
      case 'FINISHED':
        return {
          type: 'finished',
          label: 'Finished',
          details: [total && (total === 1 ? '1 ep out' : `All ${total} eps out`)],
        };
      case 'RELEASING': {
        const out = next && (hasAired ? next.episode : next.episode - 1);

        return {
          type: 'airing',
          label: 'Airing',
          details: [
            !next && 'Episodes out unknown',
            next && (total ? `${out} of ${total} eps out` : `${out} eps out`),
            upcoming,
          ],
        };
      }
      case 'NOT_YET_RELEASED':
        return hasAired
          ? { type: 'airing', label: 'Airing', details: [`${next.episode} eps out`] }
          : { type: 'upcoming', label: 'Not aired yet', details: [upcoming] };
      case 'HIATUS':
        return { type: 'stopped', label: 'On hiatus', details: [] };
      case 'CANCELLED':
        return { type: 'stopped', label: 'Cancelled', details: [] };
      default:
        return null;
    }
  }

  function renderStatus(show) {
    const status = airingStatus(show);

    return (
      status &&
      el(
        'div',
        { className: `malb-status malb-status-${status.type}` },
        el('b', {}, status.label),
        status.details.filter(Boolean).map((text) => el('span', {}, text))
      )
    );
  }

  function renderAction(show) {
    const existing = findInLibrary(show);

    if (existing) {
      return el(
        'button',
        {
          type: 'button',
          className: 'malb-add malb-added',
          title: `Open ${existing.title} in Sonarr`,
          onclick: () => navigate(`/series/${existing.titleSlug}`),
        },
        '✓ In library'
      );
    }

    const button = el(
      'button',
      { type: 'button', className: 'malb-add' },
      '+ Add'
    );

    const searchByTitle = () =>
      navigate(
        `/add/new?term=${encodeURIComponent(
          baseTitle(displayTitle(show)) || displayTitle(show)
        )}`
      );

    const add = async () => {
      button.disabled = true;
      button.textContent = 'Matching…';

      try {
        const match = await lookupSeries(show);

        if (!button.isConnected) {
          return;
        }

        if (match) {
          navigate(`/add/new?term=${encodeURIComponent(`tvdb:${match.tvdbId}`)}`);
          openAddDialog();
          return;
        }

        button.textContent = 'No match: search title';
        button.title = 'TVDB may not list this show yet';
        button.onclick = searchByTitle;
      } catch (error) {
        console.error('MAL Browser: lookup failed', error);
        button.textContent = 'Lookup failed: retry';
      }

      button.disabled = false;
    };

    button.onclick = add;

    return button;
  }

  function renderCard(show) {
    const title = displayTitle(show);
    const studios = show.studios.nodes.map((s) => s.name).join(', ');
    const link = show.idMal
      ? `https://myanimelist.net/anime/${Number(show.idMal)}`
      : `https://anilist.co/anime/${Number(show.id)}`;

    const meta = [
      formatDate(show.startDate),
      show.episodes ? `${show.episodes} eps` : '? eps',
      show.duration ? `${show.duration} min` : null,
    ].filter(Boolean);

    return el(
      'article',
      { className: 'malb-card' },
      el(
        'h3',
        { className: 'malb-title' },
        el(
          'a',
          {
            href: link,
            target: '_blank',
            rel: 'noopener noreferrer',
            title: show.title.romaji || title,
          },
          title
        )
      ),
      el('div', { className: 'malb-meta' }, meta.join('  ·  ')),
      renderStatus(show),
      el(
        'div',
        { className: 'malb-genres' },
        show.genres.map((genre) =>
          el(
            'button',
            {
              type: 'button',
              title: `Show only ${genre}`,
              onclick: () => {
                state.genre = state.genre === genre ? '' : genre;
                render();
              },
            },
            genre
          )
        )
      ),
      el(
        'div',
        { className: 'malb-body' },
        el('img', { src: show.coverImage.large, alt: '', loading: 'lazy' }),
        el(
          'div',
          { className: 'malb-info', tabIndex: 0 },
          el('p', {}, show.description || 'No synopsis yet.'),
          studios && el('div', {}, el('b', {}, 'Studio '), studios),
          show.source &&
            el(
              'div',
              {},
              el('b', {}, 'Source '),
              capitalize(show.source.toLowerCase().replace(/_/g, ' '))
            )
        )
      ),
      el(
        'div',
        { className: 'malb-footer' },
        el(
          'span',
          { title: 'AniList score' },
          `★ ${show.averageScore ? (show.averageScore / 10).toFixed(1) : 'N/A'}`
        ),
        el(
          'span',
          { title: 'AniList members' },
          `♟ ${show.popularity.toLocaleString()}`
        ),
        renderAction(show)
      )
    );
  }

  function renderResults() {
    const container = document.querySelector(`#${PANEL_ID} .malb-results`);

    if (!container) {
      return;
    }

    if (state.loading) {
      container.replaceChildren(
        el('p', { className: 'malb-message', role: 'status' }, 'Loading season…')
      );
      return;
    }

    if (state.error) {
      container.replaceChildren(
        el(
          'div',
          { className: 'malb-message', role: 'alert' },
          el('p', {}, `Could not load this season. ${state.error}`),
          el(
            'button',
            { type: 'button', className: 'malb-add', onclick: loadSeason },
            'Try again'
          )
        )
      );
      return;
    }

    const shows = visibleShows();

    container.replaceChildren(
      el(
        'div',
        { className: 'malb-count', role: 'status' },
        `${shows.length} ${shows.length === 1 ? 'show' : 'shows'}`
      ),
      shows.length
        ? el('div', { className: 'malb-grid' }, shows.map(renderCard))
        : el('p', { className: 'malb-message' }, 'No shows match.')
    );
  }

  function renderSelect(label, value, options, onChange) {
    return el(
      'select',
      {
        'aria-label': label,
        onchange: (event) => onChange(event.target.value),
      },
      options.map(([key, text]) =>
        el('option', { value: key, selected: key === value }, text)
      )
    );
  }

  function renderNav() {
    const selected = { season: state.season, year: state.year };
    const now = currentSeason();
    const same = (a, b) => a.season === b.season && a.year === b.year;

    const tab = (target, text) =>
      el(
        'button',
        {
          type: 'button',
          className: same(target, selected) ? 'malb-active' : '',
          'aria-current': same(target, selected) ? 'true' : null,
          onclick: () => navigate(seasonPath(target)),
        },
        text || `${capitalize(target.season)} ${target.year}`
      );

    const years = [];

    for (let year = now.year + 1; year >= FIRST_YEAR; year--) {
      years.push([String(year), String(year)]);
    }

    return el(
      'div',
      { className: 'malb-nav' },
      el(
        'div',
        { className: 'malb-tabs' },
        tab(shiftSeason(selected, -1), '‹ Previous'),
        [-2, -1, 0, 1].map((offset) => tab(shiftSeason(now, offset))),
        tab(shiftSeason(selected, 1), 'Next ›')
      ),
      el(
        'div',
        { className: 'malb-jump' },
        renderSelect(
          'Season',
          state.season,
          SEASONS.map((s) => [s, capitalize(s)]),
          (season) => navigate(seasonPath({ season, year: state.year }))
        ),
        renderSelect('Year', String(state.year), years, (year) =>
          navigate(seasonPath({ season: state.season, year: Number(year) }))
        )
      )
    );
  }

  function renderFilters() {
    const genres = [...new Set(state.shows.flatMap((s) => s.genres))].sort();

    const update = (key) => (value) => {
      state[key] = value;
      savePrefs();
      render();
    };

    return el(
      'div',
      { className: 'malb-filters' },
      el(
        'div',
        { className: 'malb-tabs' },
        Object.entries(FORMATS).map(([key, { label }]) =>
          el(
            'button',
            {
              type: 'button',
              className: key === state.format ? 'malb-active' : '',
              'aria-pressed': String(key === state.format),
              onclick: () => update('format')(key),
            },
            label
          )
        )
      ),
      el('input', {
        type: 'search',
        placeholder: 'Filter by title',
        'aria-label': 'Filter by title',
        value: state.search,
        oninput: (event) => {
          state.search = event.target.value;
          renderResults();
        },
      }),
      renderSelect(
        'Genre',
        state.genre,
        [['', 'All genres'], ...genres.map((g) => [g, g])],
        update('genre')
      ),
      renderSelect(
        'Sort by',
        state.sort,
        Object.entries(SORTS).map(([key, text]) => [key, `Sort: ${text}`]),
        update('sort')
      ),
      el(
        'label',
        {},
        el('input', {
          type: 'checkbox',
          checked: state.hideAdded,
          onchange: (event) => update('hideAdded')(event.target.checked),
        }),
        ' Hide shows in library'
      )
    );
  }

  function render() {
    const inner = document.querySelector(`#${PANEL_ID} .malb-inner`);

    if (!inner) {
      return;
    }

    inner.replaceChildren(
      el(
        'h1',
        {},
        `${capitalize(state.season)} ${state.year} Anime`
      ),
      renderNav(),
      renderFilters(),
      el('div', { className: 'malb-results' })
    );

    renderResults();
  }

  // --------------------------------------------------- fitting into Sonarr

  function findSidebar() {
    return document.querySelector('[class*="sidebarContainer"]');
  }

  function menuIcon() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    const path = document.createElementNS(ns, 'path');

    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '16');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.verticalAlign = 'middle';
    path.setAttribute('d', 'M3 4h5v16H3zM10 4h5v16h-5zM17 4h4v16h-4z');
    path.setAttribute('fill', 'currentColor');
    svg.append(path);

    return svg;
  }

  // Copies Sonarr's own Calendar entry so the item matches the installed version
  function ensureMenuItem() {
    const sidebar = findSidebar();
    const calendarLink =
      sidebar && sidebar.querySelector(`a[href="${urlBase()}/calendar"]`);

    if (!calendarLink) {
      return;
    }

    let item = document.getElementById(MENU_ID);

    if (!item) {
      const calendarItem = calendarLink.parentElement;
      item = calendarItem.cloneNode(true);
      item.id = MENU_ID;

      [item, ...item.querySelectorAll('*')].forEach((node) => {
        [...node.classList]
          .filter((name) => name.includes('isActive'))
          .forEach((name) => node.classList.remove(name));
      });

      const link = item.querySelector('a');
      const icon = link.querySelector('[class*="iconContainer"]');

      if (icon) {
        icon.replaceChildren(menuIcon());
      }

      link.replaceChildren(...(icon ? [icon] : []), 'MAL Browser');
      link.href = urlBase() + ROUTE;
      link.removeAttribute('aria-current');
      link.addEventListener('click', (event) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey) {
          return;
        }

        event.preventDefault();
        navigate(ROUTE);

        // On small screens Sonarr closes its menu when you click outside it
        setTimeout(() => document.body.click(), 0);
      });

      calendarItem.before(item);
    }

    const link = item.querySelector('a');

    if (isOpen() !== link.classList.contains('malb-menu-active')) {
      link.classList.toggle('malb-menu-active', isOpen());

      if (isOpen()) {
        link.setAttribute('aria-current', 'page');
      } else {
        link.removeAttribute('aria-current');
      }
    }
  }

  function ensurePanel() {
    const open = isOpen();
    const panel = document.getElementById(PANEL_ID);

    document.documentElement.classList.toggle(OPEN_CLASS, open);

    if (!open) {
      if (panel) {
        panel.remove();
        requestId++;
        state.season = null;
      }

      return;
    }

    const sidebar = findSidebar();

    if (!sidebar) {
      return;
    }

    if (!panel) {
      sidebar.parentElement.append(
        el(
          'main',
          { id: PANEL_ID, 'aria-label': 'MAL Browser' },
          el('div', { className: 'malb-inner' })
        )
      );
    }

    const target = readSeasonFromUrl();

    if (target.season !== state.season || target.year !== state.year) {
      Object.assign(state, target);
      loadSeason();
    } else if (!panel) {
      render();
    }

    const title = 'MAL Browser - Sonarr';

    if (document.title !== title) {
      document.title = title;
    }
  }

  function sync() {
    ensureMenuItem();
    ensurePanel();
  }

  let syncQueued = false;

  function queueSync() {
    if (!syncQueued) {
      syncQueued = true;
      setTimeout(() => {
        syncQueued = false;
        sync();
      }, 0);
    }
  }

  function addStyles() {
    // Both v4 and v5 define these colour variables, so themes carry over
    const css = `
      html.${OPEN_CLASS} [class*="sidebarContainer"] ~ :not(#${PANEL_ID}) { display: none !important; }
      html.${OPEN_CLASS} [class*="sidebarContainer"] [class*="isActive"]:not(.malb-menu-active) { background-color: transparent; border-left-color: transparent; }
      #${MENU_ID} .malb-menu-active { background-color: var(--sidebarActiveBackgroundColor); }
      #${PANEL_ID} { --malb-accent: var(--accent, var(--themeBlue, #35c5f4)); position: relative; flex: 1 1 0; min-width: 0; color: var(--textColor); scrollbar-color: var(--borderColor) transparent; }
      #${PANEL_ID} .malb-inner { position: absolute; inset: 0; overflow-y: auto; padding: 20px; }
      #${PANEL_ID} h1 { margin: 0 0 16px; font-size: 24px; font-weight: 600; }
      #${PANEL_ID} button, #${PANEL_ID} select, #${PANEL_ID} input { font: inherit; color: inherit; }
      #${PANEL_ID} button { cursor: pointer; }
      #${PANEL_ID} :is(button, select, input, a, .malb-info):focus-visible { outline: 2px solid var(--malb-accent); outline-offset: 1px; }
      .malb-nav, .malb-filters { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 14px; }
      .malb-nav { justify-content: space-between; padding-bottom: 14px; border-bottom: 1px solid var(--borderColor); }
      .malb-tabs, .malb-jump { display: flex; flex-wrap: wrap; gap: 4px; }
      .malb-tabs button { padding: 6px 12px; border: 1px solid transparent; border-radius: 6px; background: none; }
      .malb-tabs button:hover { background: var(--cardBackgroundColor); }
      .malb-tabs button.malb-active { border-color: var(--malb-accent); background: var(--cardBackgroundColor); font-weight: 600; }
      #${PANEL_ID} select, #${PANEL_ID} input[type="search"] { height: 34px; padding: 0 10px; border: 1px solid var(--borderColor); border-radius: 6px; background-color: var(--inputBackgroundColor); }
      #${PANEL_ID} option { background-color: var(--inputBackgroundColor); color: var(--textColor); }
      .malb-filters label { display: inline-flex; align-items: center; gap: 6px; margin: 0; font-weight: normal; cursor: pointer; }
      .malb-filters input[type="checkbox"] { margin: 0; }
      .malb-count { margin-bottom: 10px; color: var(--helpTextColor); font-size: 13px; }
      .malb-message { padding: 40px 0; text-align: center; }
      .malb-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(340px, 100%), 1fr)); gap: 16px; }
      .malb-card { display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--borderColor); border-radius: 8px; background: var(--cardBackgroundColor); }
      .malb-title { overflow: hidden; margin: 10px 12px 2px; font-size: 15px; font-weight: 600; line-height: 1.35; text-align: center; text-overflow: ellipsis; white-space: nowrap; }
      .malb-title a { color: inherit; }
      .malb-title a:hover { color: var(--malb-accent); }
      .malb-meta { color: var(--helpTextColor); font-size: 12px; text-align: center; }
      .malb-status { --malb-status: var(--helpTextColor); display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 2px 10px; margin: 6px 12px 0; padding: 3px 8px; border-radius: 6px; background: color-mix(in srgb, var(--malb-status) 16%, transparent); font-size: 12px; }
      .malb-status b::before { display: inline-block; margin-right: 6px; width: 8px; height: 8px; border-radius: 50%; background: var(--malb-status); content: ""; }
      .malb-status-airing { --malb-status: var(--successColor, #27c24c); }
      .malb-status-finished { --malb-status: var(--malb-accent); }
      .malb-status-stopped { --malb-status: var(--dangerColor, #f05050); }
      .malb-genres { display: flex; flex-wrap: wrap; justify-content: center; align-content: center; gap: 4px; min-height: 34px; padding: 6px 12px; }
      #${PANEL_ID} .malb-genres button { padding: 1px 8px; border: 1px solid var(--borderColor); border-radius: 10px; background: none; font-size: 11px; }
      .malb-genres button:hover { border-color: var(--malb-accent); }
      .malb-body { display: flex; height: 230px; }
      .malb-body img { flex: 0 0 160px; width: 160px; height: 230px; object-fit: cover; }
      .malb-info { flex: 1 1 0; min-width: 0; overflow-y: auto; padding: 0 12px 8px; font-size: 12px; line-height: 1.5; }
      .malb-info p { margin: 0 0 8px; white-space: pre-line; }
      .malb-footer { display: flex; align-items: center; gap: 14px; padding: 8px 12px; border-top: 1px solid var(--borderColor); font-size: 13px; }
      .malb-add { margin-left: auto; padding: 5px 12px; border: 1px solid var(--malb-accent); border-radius: 6px; background: none; }
      .malb-add:hover:not(:disabled) { background: color-mix(in srgb, var(--malb-accent) 20%, transparent); }
      .malb-add:disabled { opacity: 0.6; }
      .malb-added { border-color: var(--successColor, #27c24c); }
      @media only screen and (max-width: 768px) {
        #${PANEL_ID} .malb-inner { position: static; overflow: visible; padding: 12px; }
        .malb-body img { flex-basis: 130px; width: 130px; }
      }`;

    document.head.append(el('style', {}, css));
  }

  function start() {
    addStyles();

    ['pushState', 'replaceState'].forEach((name) => {
      const original = window.history[name];

      window.history[name] = function (...args) {
        const result = original.apply(this, args);
        queueSync();

        return result;
      };
    });

    window.addEventListener('popstate', queueSync);

    // Sonarr redraws its menu, so put the item back whenever it goes missing
    new MutationObserver(queueSync).observe(document.body, {
      childList: true,
      subtree: true,
    });

    sync();
  }

  if (document.body) {
    start();
  } else {
    document.addEventListener('DOMContentLoaded', start);
  }
})();
