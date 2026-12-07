import { Inject } from '@nestjs/common';

export const REDIS = 'Redis';
export const InyectarRedis = () => Inject(REDIS);
