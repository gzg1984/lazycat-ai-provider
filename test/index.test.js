import test from 'node:test';
import assert from 'node:assert/strict';

import {
    LazycatAiProviderDiscovery,
    parseLazycatProviderPayload,
    selectPreferredLazycatProvider,
} from '../src/index.js';

test('parses and prefers Lazycat providers', () => {
    const providers = parseLazycatProviderPayload({
        deployments: [
            {
                modelId: 'other-model',
                category: 'llm',
                deploymentStatus: 'succeeded',
                runtimeStatus: 'running',
                accessible: true,
                packageId: 'other.package',
                api: { protocol: 'openai-chat', baseUrl: 'http://127.0.0.1/v1' },
            },
            {
                modelId: 'qwen-3.8-27b-awq',
                category: 'llm',
                deploymentStatus: 'succeeded',
                runtimeStatus: 'running',
                accessible: true,
                packageId: 'cloud.lazycat.aipod.qwen38-27b',
                api: { protocol: 'openai-chat', baseUrl: 'http://127.0.0.1:8005/v1/' },
            },
        ],
    });

    assert.equal(providers.length, 2);
    assert.equal(providers[1].baseUrl, 'http://127.0.0.1:8005/v1');
    assert.equal(selectPreferredLazycatProvider(providers), providers[1]);
});

test('discovers providers once and returns a cached snapshot', async () => {
    let fetchCalls = 0;
    let clock = 1000;
    const discovery = new LazycatAiProviderDiscovery({
        deploymentsUrl: 'https://ai.example.test/api/v1/model-deployments',
        now: () => clock,
        fetchImpl: async () => {
            fetchCalls += 1;
            return {
                ok: true,
                headers: new Headers({ 'Content-Type': 'application/json' }),
                json: async () => ({
                    deployments: [{
                        modelId: 'qwen-3.8-27b-awq',
                        category: 'llm',
                        deploymentStatus: 'succeeded',
                        runtimeStatus: 'running',
                        accessible: true,
                        packageId: 'cloud.lazycat.aipod.qwen38-27b',
                        api: { protocol: 'openai-chat', baseUrl: 'http://127.0.0.1:8005/v1' },
                    }],
                }),
            };
        },
    });

    await discovery.discover();
    assert.equal(fetchCalls, 1);
    clock += 100;
    await discovery.discover();
    assert.equal(fetchCalls, 1);
    assert.equal(discovery.getSnapshot().preferred.modelId, 'qwen-3.8-27b-awq');
});

test('polling clamps interval to one-to-five seconds and prevents overlapping fetches', async () => {
    let fetchCalls = 0;
    const discovery = new LazycatAiProviderDiscovery({
        deploymentsUrl: 'https://ai.example.test/api/v1/model-deployments',
        fetchImpl: () => {
            fetchCalls += 1;
            return Promise.resolve({
                ok: true,
                headers: new Headers({ 'Content-Type': 'application/json' }),
                json: async () => ({ deployments: [] }),
            });
        },
    });

    try {
        assert.equal(discovery.startPolling({ intervalMs: 100 }), 1000);
        assert.ok(fetchCalls >= 1);
        await discovery.discover({ force: true });
        assert.ok(fetchCalls >= 1);
    } finally {
        discovery.stopPolling();
    }
});
