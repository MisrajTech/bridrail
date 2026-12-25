//@if pages
import { All, Controller, Get, Injectable, Module, Req, Res } from '@nestjs/common';
//@else
import { All, Controller, Injectable, Module, Req, Res } from '@nestjs/common';
//@end
import type { OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import type { Request, Response } from 'express';
import { checkout } from './checkout.ts';
import { runJobs } from './jobs.ts';
//@if pages
import { pages } from './pages.ts';
//@end
import { staff } from './staff.ts';
import { send, toRequest } from './web.ts';

/** Every request of the checkout, and the providers’ webhooks at `webhook/<provider>`. */
@Controller('api/checkout')
export class CheckoutController {
  @All('*path')
  async handle(@Req() request: Request, @Res() response: Response): Promise<void> {
    await send(await checkout(toRequest(request, request.originalUrl)), response);
  }
}

/** Orders and refunds. Closed until `isStaff` in staff.ts lets somebody in. */
@Controller('api/staff')
export class StaffController {
  @All('*path')
  async handle(@Req() request: Request, @Res() response: Response): Promise<void> {
    await send(await staff(toRequest(request, request.originalUrl)), response);
  }
}
//@if pages

@Controller()
export class PagesController {
  @Get('*path')
  async handle(@Req() request: Request, @Res() response: Response): Promise<void> {
    await send(await pages(toRequest(request, request.originalUrl)), response);
  }
}
//@end

/** Ships paid orders and settles open ones, every minute. */
@Injectable()
export class JobsService implements OnModuleInit, OnApplicationShutdown {
  private timer?: NodeJS.Timeout;

  onModuleInit(): void {
    this.timer = setInterval(() => void runJobs(), 60_000);
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
  }
}

@Module({
  //@if pages
  // The pages come last: their route matches every address.
  controllers: [CheckoutController, StaffController, PagesController],
  //@else
  controllers: [CheckoutController, StaffController],
  //@end
  providers: [JobsService],
})
export class AppModule {}
