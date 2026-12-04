// Liveness check, also used as the smoke test after each deployment.
import { app } from '@azure/functions';

app.http('health-http', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'health',
  handler: async () => ({ status: 200, jsonBody: { status: 'ok', service: 'catalogue-service' } }),
});
