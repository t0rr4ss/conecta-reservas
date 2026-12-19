import { dispatch } from '@/server/http';

export const runtime='nodejs';
export const dynamic='force-dynamic';
type RouteContext={params:Promise<{path:string[]}>};
async function handler(request:Request,context:RouteContext){
  return dispatch(request,(await context.params).path);
}
export const GET=handler;
export const POST=handler;
export const PATCH=handler;
export const DELETE=handler;
