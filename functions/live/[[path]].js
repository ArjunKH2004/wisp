import { route } from '../../src/router.js';
export const onRequest = ({ request, env }) => route(request, env);
