// Entry point for GET /api/availability. Protected by the Auth0 JWT, any signed-in role.
import { app } from '@azure/functions';
import type { HttpRequest, HttpResponseInit, InvocationContext } from '@azure/functions';
import { getAuthenticator, getAvailabilityService } from '../config/appServices';
import { handleGetAvailability } from '../http/availability-handler';

export async function availabilityHttp(
  request: HttpRequest,
  context: InvocationContext,
): Promise<HttpResponseInit> {
  return handleGetAvailability(request.headers.get('authorization'), {
    authenticate: getAuthenticator(),
    getAvailability: getAvailabilityService(),
    log: (level, event) => context[level](JSON.stringify(event)),
  });
}

app.http('availability-http', {
  methods: ['GET'],
  authLevel: 'anonymous', // access is decided by the JWT, not a function key
  route: 'availability',
  handler: availabilityHttp,
});
