export const DEFAULT_LAZYCAT_PROVIDER_PREFERENCES = Object.freeze({
    packageIds: ['cloud.lazycat.aipod.qwen38-27b'],
    modelIds: ['qwen-3.8-27b-awq'],
});

export const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000;
export const DEFAULT_DISCOVERY_TIMEOUT_MS = 10000;
export const DEFAULT_POLL_INTERVAL_MS = 3000;
export const MIN_POLL_INTERVAL_MS = 1000;
export const MAX_POLL_INTERVAL_MS = 5000;

export function normalizeLazycatOpenAiBaseUrl(value) {
    if (typeof value !== 'string') {
        return null;
    }
    try {
        const url = new URL(value.trim());
        if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) {
            return null;
        }
        return url.toString().replace(/\/+$/, '');
    } catch {
        return null;
    }
}

function isRunningDeployment(deployment) {
    if (!deployment || typeof deployment !== 'object') {
        return false;
    }
    const deploymentStatus = String(deployment.deploymentStatus ?? '').toLowerCase();
    const runtimeStatus = String(deployment.runtimeStatus ?? '').toLowerCase();
    if (runtimeStatus) {
        return runtimeStatus === 'running' && deploymentStatus !== 'failed';
    }
    return deploymentStatus === 'succeeded';
}

export function parseLazycatProviderPayload(payload) {
    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.deployments)) {
        return [];
    }
    return payload.deployments
        .filter(deployment => deployment.category === 'llm' || !deployment.category)
        .filter(deployment => deployment.accessible !== false)
        .filter(isRunningDeployment)
        .map(deployment => {
            const api = deployment.api && typeof deployment.api === 'object' ? deployment.api : {};
            const protocol = String(api.protocol ?? '').toLowerCase();
            if (protocol && protocol !== 'openai-chat' && !protocol.startsWith('openai')) {
                return null;
            }
            const baseUrl = normalizeLazycatOpenAiBaseUrl(api.baseUrl);
            const modelId = typeof deployment.modelId === 'string'
                ? deployment.modelId.trim()
                : (typeof api.modelId === 'string' ? api.modelId.trim() : '');
            if (!baseUrl || !modelId) {
                return null;
            }
            return {
                id: String(deployment.id ?? deployment.key ?? modelId),
                name: typeof deployment.name === 'string' && deployment.name.trim()
                    ? deployment.name.trim()
                    : modelId,
                modelId,
                baseUrl,
                apiKey: typeof api.apiKey === 'string' ? api.apiKey.trim() : '',
                packageId: typeof deployment.packageId === 'string' ? deployment.packageId : '',
                runtimeStatus: typeof deployment.runtimeStatus === 'string' ? deployment.runtimeStatus : '',
            };
        })
        .filter(Boolean);
}

export function selectPreferredLazycatProvider(
    providers,
    preferences = DEFAULT_LAZYCAT_PROVIDER_PREFERENCES,
) {
    if (!Array.isArray(providers) || providers.length === 0) {
        return null;
    }
    for (const packageId of preferences.packageIds || []) {
        const provider = providers.find(item => item.packageId === packageId);
        if (provider) {
            return provider;
        }
    }
    for (const modelId of preferences.modelIds || []) {
        const provider = providers.find(item => item.modelId === modelId);
        if (provider) {
            return provider;
        }
    }
    return providers[0];
}

export class LazycatAiProviderDiscovery {
    constructor({
        deploymentsUrl,
        fetchImpl = globalThis.fetch,
        cacheTtlMs = DEFAULT_CACHE_TTL_MS,
        timeoutMs = DEFAULT_DISCOVERY_TIMEOUT_MS,
        preferences = DEFAULT_LAZYCAT_PROVIDER_PREFERENCES,
        now = Date.now,
        logger = console,
    } = {}) {
        this.deploymentsUrl = deploymentsUrl;
        this.fetchImpl = fetchImpl;
        this.cacheTtlMs = cacheTtlMs;
        this.timeoutMs = timeoutMs;
        this.preferences = preferences;
        this.now = now;
        this.logger = logger;
        this.cache = {
            providers: [],
            discoveredAt: null,
            expiresAt: 0,
            error: null,
        };
        this.pollTimer = null;
        this.inFlight = null;
        this.pollIntervalMs = null;
    }

    async discover({ force = false } = {}) {
        if (this.inFlight) {
            return this.inFlight;
        }
        const now = this.now();
        if (!force && this.cache.discoveredAt && now < this.cache.expiresAt) {
            return this.getSnapshot();
        }
        if (!this.deploymentsUrl) {
            this.cache = {
                providers: [],
                discoveredAt: now,
                expiresAt: now + this.cacheTtlMs,
                error: 'Lazycat AI deployments URL is not configured.',
            };
            return this.getSnapshot();
        }
        if (typeof this.fetchImpl !== 'function') {
            throw new TypeError('A fetch implementation is required.');
        }

        this.inFlight = (async () => {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
            try {
                const response = await this.fetchImpl(this.deploymentsUrl, {
                    method: 'GET',
                    headers: { Accept: 'application/json' },
                    cache: 'no-store',
                    signal: controller.signal,
                });
                if (!response.ok) {
                    throw new Error(`Lazycat model deployments API returned HTTP ${response.status}.`);
                }
                const contentType = response.headers.get('Content-Type') || '';
                if (!contentType.includes('application/json')) {
                    throw new Error('Lazycat model deployments API did not return JSON.');
                }
                const providers = parseLazycatProviderPayload(await response.json());
                this.cache = {
                    providers,
                    discoveredAt: now,
                    expiresAt: now + this.cacheTtlMs,
                    error: null,
                };
                return this.getSnapshot();
            } catch (error) {
                this.cache = {
                    providers: [],
                    discoveredAt: now,
                    expiresAt: now + this.cacheTtlMs,
                    error: error instanceof Error ? error.message : String(error),
                };
                this.logger?.warn?.('Lazycat AI provider discovery failed:', this.cache.error);
                return this.getSnapshot();
            } finally {
                clearTimeout(timeout);
                this.inFlight = null;
            }
        })();
        return this.inFlight;
    }

    startPolling({ intervalMs = DEFAULT_POLL_INTERVAL_MS } = {}) {
        const numericInterval = Number(intervalMs);
        this.pollIntervalMs = Number.isFinite(numericInterval)
            ? Math.min(MAX_POLL_INTERVAL_MS, Math.max(MIN_POLL_INTERVAL_MS, numericInterval))
            : DEFAULT_POLL_INTERVAL_MS;

        if (this.pollTimer) {
            clearInterval(this.pollTimer);
        }

        void this.discover({ force: true });
        this.pollTimer = setInterval(() => {
            void this.discover({ force: true });
        }, this.pollIntervalMs);
        if (typeof this.pollTimer.unref === 'function') {
            this.pollTimer.unref();
        }
        return this.pollIntervalMs;
    }

    stopPolling() {
        if (this.pollTimer) {
            clearInterval(this.pollTimer);
            this.pollTimer = null;
        }
    }

    getSnapshot({ refresh = false } = {}) {
        if (refresh) {
            return this.discover({ force: true });
        }
        const now = this.now();
        if (!this.cache.discoveredAt || now >= this.cache.expiresAt) {
            void this.discover();
        }
        return {
            providers: this.cache.providers,
            preferred: selectPreferredLazycatProvider(this.cache.providers, this.preferences),
            discoveredAt: this.cache.discoveredAt,
            error: this.cache.error,
        };
    }
}
