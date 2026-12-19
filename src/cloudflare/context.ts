import { AsyncLocalStorage } from 'node:async_hooks';

type Transform = {
  transform(options:Record<string,unknown>): Transform;
  output(options:Record<string,unknown>):Promise<{response():Response}>;
};
export interface WorkerEnv {
  ASSETS: {fetch(request:Request):Promise<Response>};
  IMAGES: {
    info(stream:ReadableStream):Promise<{format:string;width:number;height:number}>;
    input(stream:ReadableStream):Transform;
  };
}
export const requestContext=new AsyncLocalStorage<WorkerEnv>();
