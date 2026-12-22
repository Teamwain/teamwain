// Fixtura SEC-GATE-1: HTTP tovární funkce jádra (toolsHttp) — endpoint je vidět a chrání ho vlastní vrstva, proto musí být v registru.
import { toolsHttp } from '@example/platform-core';

export const fixtureFactory = toolsHttp({ registry: REGISTRY, inputSchemaOf }, { serviceAccount: SA });
