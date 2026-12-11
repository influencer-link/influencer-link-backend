import { Server as HttpServer } from "node:http";
import { Server, Socket } from "socket.io";
import jwt from "jsonwebtoken";
import { getPrisma } from "../utils/prisma.js";
import { envConfig } from "../utils/env.js";
import { frontendCorsOrigin } from "../utils/cors.js";
import { logger } from "../utils/logger.js";

let ioInstance: Server | null = null;

export interface SocketData {
  userId: string;
  role: "INFLUENCER" | "BRAND" | "ADMIN";
  brandId?: string;
  brandMemberId?: string;
}

function verifyToken(token: string): SocketData | null {
  try {
    const decoded = jwt.verify(token, envConfig.JWT_SECRET) as any;
    return {
      userId: decoded.sub,
      role: decoded.role,
      brandId: decoded.brandId,
      brandMemberId: decoded.sub,
    };
  } catch {
    return null;
  }
}

async function validateDealParticipant(socket: Socket, dealId: string): Promise<boolean> {
  const data = socket.data as SocketData;
  const prisma = await getPrisma();

  const deal = await prisma.deal.findUnique({
    where: { id: dealId },
    select: { influencerUserId: true, brandId: true },
  });

  if (!deal) return false;

  if (data.role === "INFLUENCER") {
    return deal.influencerUserId === data.userId;
  } else if (data.role === "BRAND") {
    return deal.brandId === data.brandId;
  } else if (data.role === "ADMIN") {
    return true;
  }

  return false;
}

export function initSocket(httpServer: HttpServer): Server {
  const io = new Server(httpServer, {
    cors: {
      origin: frontendCorsOrigin,
      credentials: true,
    },
    transports: ["websocket", "polling"],
  });

  // Auth middleware
  io.use((socket, next) => {
    const token = socket.handshake.auth.token as string | undefined;

    if (!token) {
      return next(new Error("AUTH_INVALID"));
    }

    const data = verifyToken(token);
    if (!data) {
      return next(new Error("AUTH_INVALID"));
    }

    socket.data = data;
    next();
  });

  io.on("connection", (socket: Socket) => {
    const socketData = socket.data as SocketData;

    // join-deal event: user joins a specific deal room
    socket.on("join-deal", async (payload: { dealId: string }, ack) => {
      try {
        const { dealId } = payload;

        // Validate participant
        const isParticipant = await validateDealParticipant(socket, dealId);
        if (!isParticipant) {
          if (ack) ack({ error: "NOT_AUTHORIZED" });
          return;
        }

        // Join the room
        socket.join(`deal:${dealId}`);

        // Broadcast presence update
        io.to(`deal:${dealId}`).emit("presence-update", {
          userId: socketData.userId,
          role: socketData.role,
          online: true,
        });

        if (ack) ack({ ok: true });
      } catch (error) {
        if (ack) ack({ error: "FAILED" });
      }
    });

    // send-message event: create message and broadcast to room
    socket.on(
      "send-message",
      async (
        payload: {
          dealId: string;
          body: string;
          clientMessageId: string;
          attachmentUrl?: string;
          attachmentMimeType?: string;
          attachmentBytes?: number;
        },
        ack,
      ) => {
        try {
          const { dealId, body, clientMessageId, attachmentUrl, attachmentMimeType, attachmentBytes } =
            payload;

          logger.info({ dealId, clientMessageId }, "Socket: send-message received");

          // Validate participant
          const isParticipant = await validateDealParticipant(socket, dealId);
          if (!isParticipant) {
            logger.warn({ dealId, userId: socketData.userId }, "Socket: User not participant in deal");
            if (ack) ack({ error: "NOT_AUTHORIZED" });
            return;
          }

          const prisma = await getPrisma();

          // Create message
          const message = await prisma.dealMessage.create({
            data: {
              dealId,
              senderRole: socketData.role === "INFLUENCER" ? "INFLUENCER" : "BRAND",
              influencerUserId: socketData.role === "INFLUENCER" ? socketData.userId : null,
              brandMemberId: socketData.role === "BRAND" ? socketData.brandMemberId || null : null,
              body,
              attachmentUrl: attachmentUrl || null,
              attachmentMimeType: attachmentMimeType || null,
              attachmentBytes: attachmentBytes || null,
            },
          });

          logger.info({ messageId: message.id, dealId }, "Socket: Message created in database");

          // Broadcast to room
          io.to(`deal:${dealId}`).emit("new-message", {
            id: message.id,
            dealId: message.dealId,
            senderRole: message.senderRole,
            body: message.body,
            isSystem: message.isSystem,
            attachmentUrl: message.attachmentUrl,
            attachmentMimeType: message.attachmentMimeType,
            attachmentBytes: message.attachmentBytes,
            clientMessageId,
            createdAt: message.createdAt,
            updatedAt: message.updatedAt,
          });

          if (ack) ack({ ok: true, messageId: message.id });
        } catch (error) {
          logger.error({ error: error instanceof Error ? error.message : error, dealId: payload.dealId }, "Socket: Failed to send message");
          if (ack) ack({ error: "FAILED" });
        }
      },
    );

    // typing event: broadcast typing indicator
    socket.on("typing", (payload: { dealId: string; isTyping: boolean }) => {
      try {
        const { dealId, isTyping } = payload;
        socket.to(`deal:${dealId}`).emit("typing", {
          userId: socketData.userId,
          role: socketData.role,
          isTyping,
        });
      } catch (error) {
        // Silently fail on typing event
      }
    });

    // disconnecting event: broadcast offline presence
    socket.on("disconnecting", () => {
      try {
        const rooms = Array.from(socket.rooms);
        for (const room of rooms) {
          if (room.startsWith("deal:")) {
            io.to(room).emit("presence-update", {
              userId: socketData.userId,
              role: socketData.role,
              online: false,
            });
          }
        }
      } catch (error) {
        // Silently fail on disconnect
      }
    });
  });

  ioInstance = io;
  return io;
}

export function getIo(): Server {
  if (!ioInstance) {
    throw new Error("Socket.io not initialized");
  }
  return ioInstance;
}
