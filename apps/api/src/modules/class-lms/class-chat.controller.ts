import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { contentDisposition } from '../learning/content-disposition';
import type { PublicUser } from '../users/user.types';
import {
  ClassChatService,
  MAX_CHAT_IMAGE_BYTES,
  type UploadedChatImageFile,
} from './class-chat.service';

const uuid = new ParseUUIDPipe();
const actor = (u: PublicUser, r: Request) => ({ id: u.id, sessionId: r.sessionID });

@Controller('v2/lms-local/classes/:classId/chat')
@Roles('STUDENT', 'INSTRUCTOR')
export class ClassChatController {
  constructor(private readonly chat: ClassChatService) {}

  @Get()
  getWorkspace(
    @CurrentUser() u: PublicUser,
    @Req() r: Request,
    @Param('classId', uuid) classId: string,
  ) {
    return this.chat.getWorkspace(actor(u, r), classId);
  }

  @Post('messages')
  @UseInterceptors(
    FileInterceptor('image', {
      limits: { fileSize: MAX_CHAT_IMAGE_BYTES, files: 1 },
    }),
  )
  sendMessage(
    @CurrentUser() u: PublicUser,
    @Req() r: Request,
    @Param('classId', uuid) classId: string,
    @Body() body: { channelType?: string; studentId?: string | null; body?: string },
    @UploadedFile() image?: UploadedChatImageFile,
  ) {
    return this.chat.sendMessage(actor(u, r), classId, body, image);
  }

  @Get('messages/:messageId/image')
  async getMessageImage(
    @CurrentUser() u: PublicUser,
    @Req() r: Request,
    @Param('classId', uuid) classId: string,
    @Param('messageId', uuid) messageId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const img = await this.chat.getMessageImage(actor(u, r), classId, messageId);
    res.setHeader('Content-Type', img.mimeType);
    res.setHeader('Content-Disposition', contentDisposition('inline', img.fileName));
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(img.buffer);
  }

  @Post('messages/:messageId/pin')
  @Roles('INSTRUCTOR')
  togglePin(
    @CurrentUser() u: PublicUser,
    @Req() r: Request,
    @Param('classId', uuid) classId: string,
    @Param('messageId', uuid) messageId: string,
  ) {
    return this.chat.togglePinMessage(actor(u, r), classId, messageId);
  }

  @Post('messages/:messageId/recall')
  recallMessage(
    @CurrentUser() u: PublicUser,
    @Req() r: Request,
    @Param('classId', uuid) classId: string,
    @Param('messageId', uuid) messageId: string,
  ) {
    return this.chat.recallMessage(actor(u, r), classId, messageId);
  }

  @Delete('messages/:messageId')
  deleteMessage(
    @CurrentUser() u: PublicUser,
    @Req() r: Request,
    @Param('classId', uuid) classId: string,
    @Param('messageId', uuid) messageId: string,
  ) {
    return this.chat.recallMessage(actor(u, r), classId, messageId);
  }

  @Get('stream')
  async streamEvents(
    @CurrentUser() u: PublicUser,
    @Req() req: Request,
    @Res() res: Response,
    @Param('classId', uuid) classId: string,
  ) {
    const viewer = await this.chat.verifyAccess(actor(u, req), classId);

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    res.write(
      `data: ${JSON.stringify({ type: 'stream.connected', at: new Date().toISOString() })}\n\n`,
    );

    const sub = this.chat.subscribeToClassEvents(viewer, (event) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      }
    });

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': heartbeat\n\n');
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(heartbeat);
      sub.unsubscribe();
      if (!res.writableEnded) {
        res.end();
      }
    });
  }
}
