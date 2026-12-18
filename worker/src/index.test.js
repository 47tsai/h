import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from './index.js';

const validDocument = () => ({
  schemaVersion: 2,
  updatedAt: '2026-10-12T12:00:00.000Z',
  settings: { theme: 'dark' },
  resultHistory: [{
    id: 'history-1', url: 'https://example.com/item/1', source: 'example',
    sourceLabel: 'Example', lastAction: 'open', lastActionAt: 200, createdAt: 100,
  }],
  favorites: [{
    id: 'favorite-1', url: 'https://example.com/item/2', title: 'Example',
    createdAt: 100, updatedAt: 200,
  }],
  tombstones: [{
    key: 'favorites:deleted-1', entity: 'favorites', id: 'deleted-1', deletedAt: 200,
  }],
});

const AUTH_ENV = { CHI_AUTH_CLIENT_ID: 'test-client' };

function userinfoResponse(user = { sub: 'chi-owner', aud: 'test-client' }, status = 200) {
  return new Response(JSON.stringify(user), {
    status, headers: { 'content-type': 'application/json' },
  });
}

async function send(document, env = {}, headers = {}) {
  return worker.fetch(new Request('https://sync.example.com/api/sync', {
    method: 'POST',
    headers: {
      origin: 'https://h.chi.qzz.io',
      'content-type': 'application/json',
      authorization: 'Bearer test-token',
      ...headers,
    },
    body: JSON.stringify({ action: 'sync', document }),
  }), { ALLOWED_ORIGIN: 'https://h.chi.qzz.io', ...AUTH_ENV, ...env });
}

function mockGitHub(remoteDocument) {
  const saved = [];
  vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
    if (String(url).includes('auth.chi.qzz.io')) return userinfoResponse();
    if (!options.method || options.method === 'GET') {
      return new Response(JSON.stringify({
        sha: 'remote-sha',
        content: btoa(JSON.stringify(remoteDocument)),
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    const body = JSON.parse(options.body);
    saved.push(JSON.parse(atob(body.content)));
    return new Response(JSON.stringify({ content: { sha: 'saved-sha' } }), {
      status: 200, headers: { 'content-type': 'application/json' },
    });
  }));
  return saved;
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (String(url).includes('auth.chi.qzz.io')) return userinfoResponse();
    throw new Error('unexpected fetch: ' + url);
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('sync Worker request validation', () => {
  it('rejects duplicate IDs, URLs, and tombstone keys before remote access', async () => {
    const duplicateHistoryUrl = validDocument();
    duplicateHistoryUrl.resultHistory.push({
      ...duplicateHistoryUrl.resultHistory[0], id: 'history-2',
    });
    expect((await send(duplicateHistoryUrl)).status).toBe(400);

    const duplicateFavoriteUrl = validDocument();
    duplicateFavoriteUrl.favorites.push({
      ...duplicateFavoriteUrl.favorites[0], id: 'favorite-2',
    });
    expect((await send(duplicateFavoriteUrl)).status).toBe(400);

    const duplicateTombstone = validDocument();
    duplicateTombstone.tombstones.push({ ...duplicateTombstone.tombstones[0] });
    expect((await send(duplicateTombstone)).status).toBe(400);
  });

  it('rejects live records that conflict with deletion tombstones', async () => {
    const historyConflict = validDocument();
    historyConflict.tombstones.push({
      key: 'resultHistory:history-1', entity: 'resultHistory', id: 'history-1', deletedAt: 300,
    });
    expect((await send(historyConflict)).status).toBe(400);

    const favoriteConflict = validDocument();
    favoriteConflict.tombstones.push({
      key: 'favorites:favorite-1', entity: 'favorites', id: 'favorite-1', deletedAt: 300,
    });
    expect((await send(favoriteConflict)).status).toBe(400);
  });

  it('rejects version 1 documents and documents still carrying stopwatch records', async () => {
    const oldVersion = validDocument();
    oldVersion.schemaVersion = 1;
    oldVersion.stopwatchRecords = [{
      id: 'record-1', startedAt: 100, endedAt: 200, durationMs: 100, title: 'Timer', createdAt: 200,
    }];
    expect((await send(oldVersion)).status).toBe(400);

    const withStopwatchField = validDocument();
    withStopwatchField.stopwatchRecords = [];
    expect((await send(withStopwatchField)).status).toBe(400);
  });

  it('rejects blank IDs in every entity and tombstones', async () => {
    const blankHistoryId = validDocument();
    blankHistoryId.resultHistory[0].id = '\t ';
    expect((await send(blankHistoryId)).status).toBe(400);

    const blankFavoriteId = validDocument();
    blankFavoriteId.favorites[0].id = ' ';
    expect((await send(blankFavoriteId)).status).toBe(400);

    const blankTombstoneId = validDocument();
    blankTombstoneId.tombstones[0].id = ' ';
    blankTombstoneId.tombstones[0].key = 'favorites: ';
    expect((await send(blankTombstoneId)).status).toBe(400);
  });

  it('rejects IDs longer than the supported limit', async () => {
    const history = validDocument();
    history.resultHistory[0].id = 'x'.repeat(201);
    expect((await send(history)).status).toBe(400);

    const favorite = validDocument();
    favorite.favorites[0].id = 'x'.repeat(201);
    expect((await send(favorite)).status).toBe(400);

    const tombstone = validDocument();
    tombstone.tombstones[0].id = 'x'.repeat(201);
    tombstone.tombstones[0].key = 'favorites:' + tombstone.tombstones[0].id;
    expect((await send(tombstone)).status).toBe(400);
  });

  it('rejects unknown fields in sync documents and records', async () => {
    const extraTopLevel = validDocument();
    extraTopLevel.unexpected = true;
    expect((await send(extraTopLevel)).status).toBe(400);

    const extraTombstoneField = validDocument();
    extraTombstoneField.tombstones[0].unexpected = true;
    expect((await send(extraTombstoneField)).status).toBe(400);
  });

  it('rejects documents without the settings object required by the client', async () => {
    const missingSettings = validDocument();
    delete missingSettings.settings;
    expect((await send(missingSettings)).status).toBe(400);
  });

  it('accepts IDs at the maximum supported length', async () => {
    const document = validDocument();
    const maxId = 'x'.repeat(200);
    document.resultHistory[0].id = maxId;
    document.favorites[0].id = maxId;
    document.resultHistory[0].url = 'https://example.com/max-history';
    document.favorites[0].url = 'https://example.com/max-favorite';
    document.tombstones[0].id = 'y'.repeat(200);
    document.tombstones[0].key = 'favorites:' + document.tombstones[0].id;
    mockGitHub(validDocument());
    const response = await send(document, {
      GITHUB_OWNER: 'owner', GITHUB_REPO: 'repo', GITHUB_TOKEN: 'token',
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.document.resultHistory.some((item) => item.id === maxId)).toBe(true);
    expect(body.document.favorites.some((item) => item.id === maxId)).toBe(true);
    expect(body.document.tombstones.some((item) => item.id === 'y'.repeat(200))).toBe(true);
  });

  it('rejects non-JSON requests without trying to sync', async () => {
    const response = await worker.fetch(new Request('https://sync.example.com/api/sync', {
      method: 'POST',
      headers: { origin: 'https://h.chi.qzz.io', 'content-type': 'text/plain', authorization: 'Bearer test-token' },
      body: 'not json',
    }), { ALLOWED_ORIGIN: 'https://h.chi.qzz.io', ...AUTH_ENV });
    expect(response.status).toBe(400);
  });
});


describe('sync Worker merge behavior', () => {
  const githubEnv = {
    GITHUB_OWNER: 'owner',
    GITHUB_REPO: 'repo',
    GITHUB_TOKEN: 'test-token',
    GITHUB_BRANCH: 'main',
    GITHUB_FILE_PATH: 'data/sync.json',
  };

  it('does not resurrect a local history item deleted on another device', async () => {
    const local = validDocument();
    const remote = validDocument();
    remote.resultHistory = [];
    remote.tombstones = [{
      key: 'resultHistory:history-1',
      entity: 'resultHistory',
      id: 'history-1',
      deletedAt: 300,
    }];
    const saved = mockGitHub(remote);

    const response = await send(local, githubEnv);
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.document.resultHistory).toEqual([]);
    expect(result.document.tombstones).toContainEqual(remote.tombstones[0]);
    expect(saved).toHaveLength(1);
    expect(saved[0].resultHistory).toEqual([]);
  });

  it('uses remote data when matching records have equal timestamps', async () => {
    const local = validDocument();
    local.favorites[0].title = 'Local title';
    const remote = validDocument();
    remote.favorites[0].title = 'Remote title';
    const saved = mockGitHub(remote);

    const response = await send(local, githubEnv);
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.document.favorites).toHaveLength(1);
    expect(result.document.favorites[0].title).toBe('Remote title');
    expect(saved[0].favorites[0].title).toBe('Remote title');
  });

  it('canonicalizes same-URL favorites and history items from different devices', async () => {
    const local = validDocument();
    local.resultHistory[0] = {
      ...local.resultHistory[0],
      id: 'local-history',
      url: 'https://example.com/shared-history',
      lastActionAt: 500,
      createdAt: 400,
    };
    local.favorites[0] = {
      ...local.favorites[0],
      id: 'local-favorite',
      url: 'https://example.com/shared-favorite',
      updatedAt: 500,
      createdAt: 400,
    };

    const remote = validDocument();
    remote.resultHistory[0] = {
      ...remote.resultHistory[0],
      id: 'remote-history',
      url: 'https://example.com/shared-history',
      lastActionAt: 500,
      createdAt: 300,
    };
    remote.favorites[0] = {
      ...remote.favorites[0],
      id: 'remote-favorite',
      url: 'https://example.com/shared-favorite',
      updatedAt: 500,
      createdAt: 300,
    };

    const saved = mockGitHub(remote);
    const response = await send(local, githubEnv);
    expect(response.status).toBe(200);
    const result = await response.json();

    expect(result.document.resultHistory).toHaveLength(1);
    expect(result.document.resultHistory[0].id).toBe('remote-history');
    expect(result.document.resultHistory[0].createdAt).toBe(300);
    expect(result.document.favorites).toHaveLength(1);
    expect(result.document.favorites[0].id).toBe('remote-favorite');
    expect(result.document.favorites[0].createdAt).toBe(300);
    expect(saved[0].resultHistory).toEqual(result.document.resultHistory);
    expect(saved[0].favorites).toEqual(result.document.favorites);
  });


  it('keeps the canonical remote ID while applying newer local data for the same URL', async () => {
    const local = validDocument();
    local.favorites[0] = {
      ...local.favorites[0],
      id: 'local-favorite-newer',
      url: 'https://example.com/shared-favorite',
      title: 'New local title',
      notes: 'Updated on this device',
      updatedAt: 900,
      createdAt: 400,
    };

    const remote = validDocument();
    remote.favorites[0] = {
      ...remote.favorites[0],
      id: 'remote-favorite-canonical',
      url: 'https://example.com/shared-favorite',
      title: 'Older remote title',
      notes: 'Older remote note',
      updatedAt: 500,
      createdAt: 300,
    };

    const saved = mockGitHub(remote);
    const response = await send(local, githubEnv);
    expect(response.status).toBe(200);
    const result = await response.json();

    expect(result.document.favorites).toHaveLength(1);
    expect(result.document.favorites[0]).toMatchObject({
      id: 'remote-favorite-canonical',
      title: 'New local title',
      notes: 'Updated on this device',
      updatedAt: 900,
      createdAt: 300,
    });
    expect(saved[0].favorites).toEqual(result.document.favorites);
  });

});

describe('sync Worker write authorization', () => {
  it('rejects writes without a token and never calls GitHub', async () => {
    const fetchMock = vi.fn(async () => { throw new Error('must not fetch'); });
    vi.stubGlobal('fetch', fetchMock);
    const response = await send(validDocument(), {}, { authorization: '' });
    expect(response.status).toBe(401);
    expect((await response.json()).error).toBe('AUTH_REQUIRED');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects an invalid token', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => userinfoResponse({ error: 'invalid' }, 401)));
    const response = await send(validDocument());
    expect(response.status).toBe(401);
    expect((await response.json()).error).toBe('AUTH_INVALID');
  });

  it('rejects tokens for another subject or audience', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => userinfoResponse({ sub: 'someone-else', aud: 'test-client' })));
    expect((await send(validDocument())).status).toBe(401);
    vi.stubGlobal('fetch', vi.fn(async () => userinfoResponse({ sub: 'chi-owner', aud: 'other-client' })));
    expect((await send(validDocument())).status).toBe(401);
  });

  it('fails closed with 503 when client_id is not configured', async () => {
    const fetchMock = vi.fn(async () => { throw new Error('must not fetch'); });
    vi.stubGlobal('fetch', fetchMock);
    const response = await send(validDocument(), { CHI_AUTH_CLIENT_ID: '' });
    expect(response.status).toBe(503);
    expect((await response.json()).error).toBe('AUTH_NOT_CONFIGURED');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns 502 when Chi Auth is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down'); }));
    const response = await send(validDocument());
    expect(response.status).toBe(502);
    expect((await response.json()).error).toBe('AUTH_UNAVAILABLE');
  });

  it('allows CORS preflight for the authorization header', async () => {
    const response = await worker.fetch(new Request('https://sync.example.com/api/sync', {
      method: 'OPTIONS',
      headers: { origin: 'https://h.chi.qzz.io' },
    }), { ALLOWED_ORIGIN: 'https://h.chi.qzz.io', ...AUTH_ENV });
    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-headers')).toContain('authorization');
  });
});
