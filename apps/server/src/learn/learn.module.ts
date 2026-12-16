import { Module } from '@nestjs/common';
import { LearnController } from './learn.controller.js';
import { LearnService } from './learn.service.js';

/** "Aprender": training tracks. API process only. */
@Module({
  controllers: [LearnController],
  providers: [LearnService],
})
export class LearnModule {}
