import { elevenlabs } from './elevenlabs';
import { firecrawl } from './firecrawl';
import { higgsfield } from './higgsfield';
import { runway } from './runway';
import type { Provider } from './types';

/** Registration list. To add a service, write one provider module and add it here. */
export const providers: Provider[] = [higgsfield, runway, elevenlabs, firecrawl];
