# Lazycat AI Provider

Standalone Node.js module for discovering OpenAI-compatible AI providers from a Lazycat AI App deployment API.

The package is framework-free and can be used by Node.js services, CLIs, bots, or applications hosted inside Lazycat.

## Public API

```js
import {
    LazycatAiProviderDiscovery,
    parseLazycatProviderPayload,
    selectPreferredLazycatProvider,
} from 'lazycat-ai-provider';

const discovery = new LazycatAiProviderDiscovery({
    deploymentsUrl: process.env.LAZYCAT_AI_DEPLOYMENTS_URL,
});

await discovery.discover();
const snapshot = discovery.getSnapshot();

console.log(snapshot.preferred);
console.log(snapshot.providers);
```

The package has no Express dependency and does not read cookies or UI settings.

## Discovery behavior

`LazycatAiProviderDiscovery`:

1. GETs the deployment API URL.
2. Uses a five-minute in-memory cache by default.
3. Requires JSON.
4. Keeps only running, accessible, OpenAI-compatible LLM deployments.
5. Applies package and model preferences to select a default provider.
6. Returns the first valid provider as a fallback.

For a long-running backend, start polling:

```js
discovery.startPolling({ intervalMs: 3000 });

// On shutdown
discovery.stopPolling();
```

Polling is clamped to 1 to 5 seconds. The default is 3 seconds. A running request is reused and overlapping polls are prevented.

The default preferences are:

- Package: `cloud.lazycat.aipod.qwen38-27b`
- Model: `qwen-3.8-27b-awq`

Override them through `preferences`:

```js
const discovery = new LazycatAiProviderDiscovery({
    deploymentsUrl,
    preferences: {
        packageIds: ['my-preferred-package'],
        modelIds: ['my-preferred-model'],
    },
});
```

## Deployment API

Configure the exact deployment API URL in the consuming application:

```yaml
environment:
  LAZYCAT_AI_DEPLOYMENTS_URL: https://ai.<box-domain>/api/v1/model-deployments
```

The API is expected to return:

```json
{
  "deployments": [
    {
      "id": "deployment-id",
      "name": "Example model",
      "modelId": "example-model",
      "category": "llm",
      "deploymentStatus": "succeeded",
      "runtimeStatus": "running",
      "accessible": true,
      "packageId": "example.package",
      "api": {
        "protocol": "openai-chat",
        "baseUrl": "https://api.example.invalid/v1",
        "apiKey": ""
      }
    }
  ]
}
```

## Options

`LazycatAiProviderDiscovery` options:

- `deploymentsUrl`: exact deployment API URL.
- `fetchImpl`: dependency-injected fetch implementation, default `globalThis.fetch`.
- `cacheTtlMs`: cache lifetime, default 5 minutes.
- `timeoutMs`: discovery timeout, default 10 seconds.
- `preferences`: package/model preference lists.
- `now`: function returning the current timestamp.
- `logger`: optional object with `warn`.
- `startPolling({ intervalMs })`: starts recurring discovery; interval is clamped to 1–5 seconds.
- `stopPolling()`: stops recurring discovery.

## Testing

```sh
npm test
```

The module has no runtime dependencies other than Node.js 20 or newer.

## Installation

Install the repository release pinned to tag `v0.1.0`:

```sh
npm install github:gzg1984/lazycat-ai-provider#v0.1.0
```

Package import:

```js
import {
    LazycatAiProviderDiscovery,
    parseLazycatProviderPayload,
    selectPreferredLazycatProvider,
} from 'lazycat-ai-provider';
```

The tag prevents a consuming project from silently receiving a newer, potentially incompatible GitHub commit. To upgrade, review the module changelog and explicitly select a newer tag.
