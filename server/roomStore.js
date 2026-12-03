import crypto from "crypto";
import { FALLBACK_NAMES, INITIAL_CASH, PLAYER_AVATARS, PLAYER_COLORS } from "../shared/constants.js";

export const WAITING_RECONNECT_MS = 20_000;

const ROOM_IDLE_TTL_MS = 4 * 60 * 60 * 1000;

const AI_PERSONALITIES = [
  ["abacus", "精明算盘"],
  ["tycoon", "扩店狂魔"],
  ["neighbor", "互惠邻居"],
];

export class RoomStore {
  constructor() {
    this.rooms = new Map();
  }

  get size() {
    return this.rooms.size;
  }

  get(code) {
    const key = String(code || "").trim().toUpperCase();
    return this.rooms.get(key) || null;
  }

  has(code) {
    return Boolean(this.get(code));
  }

  delete(code) {
    const key = String(code || "").trim().toUpperCase();
    for (const timer of this.rooms.get(key)?._botTimers || []) clearTimeout(timer);
    for (const player of this.rooms.get(key)?.players || []) clearTimeout(player.waitingTimer);
    return this.rooms.delete(key);
  }

  setAiDifficulty({ room, playerId, difficulty }) {
    if (!room || room.hostId !== playerId) return "只有房主可以设置 AI 难度。";
    if (room.phase !== "waiting") return "只能在等待室设置 AI 难度。";
    if (!["easy", "standard", "sharp"].includes(difficulty)) return "无效的 AI 难度。";
    room.aiDifficulty = difficulty;
    this.touch(room);
    return null;
  }

  addBotToRoom(code) {
    const room = this.get(code);
    if (!room) return { error: "房间不存在。" };
    if (room.phase !== "waiting") return { error: "游戏已开始，不能添加 AI 掌柜。" };
    if (room.players.length >= (room.maxPlayers || 4)) return { error: "房间已经满员。" };
    const player = this.createPlayer({ nickname: "", room, isBot: true });
    const index = room.nextAiPersonality ?? 0;
    [player.aiPersonality, player.aiPersonalityLabel] = AI_PERSONALITIES[index];
    room.nextAiPersonality = (index + 1) % AI_PERSONALITIES.length;
    room.players.push(player);
    this.touch(room);
    return { room, player };
  }

  removeBotFromRoom(code, botId) {
    const room = this.get(code);
    if (!room) return { error: "房间不存在。" };
    if (room.phase !== "waiting") return { error: "游戏已开始，不能移除 AI 掌柜。" };
    const bot = room.players.find((player) => player.id === botId && player.isBot);
    if (!bot) return { error: "没有找到这位 AI 掌柜。" };
    room.players = room.players.filter((player) => player.id !== botId);
    this.touch(room);
    return { room, player: bot };
  }

  kickPlayer({ code, hostId, targetPlayerId }) {
    const room = this.get(code);
    if (!room) return { error: "房间不存在。" };
    if (room.hostId !== hostId) return { error: "只有房主可以请离玩家。" };
    if (room.phase !== "waiting") return { error: "只能在等待室请离玩家。" };
    if (targetPlayerId === hostId) return { error: "房主不能请离自己。" };
    const kickedPlayer = room.players.find((player) => player.id === targetPlayerId && !player.isBot);
    if (!kickedPlayer) return { error: "没有找到这位真人玩家。" };
    clearTimeout(kickedPlayer.waitingTimer);
    delete kickedPlayer.waitingTimer;
    room.players = room.players.filter((player) => player !== kickedPlayer);
    this.touch(room);
    return { room, kickedPlayer };
  }

  makeRoomCode() {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let code = "";
    do {
      code = Array.from({ length: 4 }, () => alphabet[crypto.randomInt(alphabet.length)]).join("");
    } while (this.rooms.has(code));
    return code;
  }

  makeFallbackName(room) {
    const used = new Set(room?.players?.map((player) => player.name) || []);
    const available = FALLBACK_NAMES.filter((name) => !used.has(name));
    const pool = available.length ? available : FALLBACK_NAMES;
    return pool[crypto.randomInt(pool.length)];
  }

  normalizePlayerName(nickname, room) {
    const cleaned = String(nickname || "").trim().slice(0, 8);
    const used = new Set(room?.players?.map((player) => player.name) || []);
    if (!cleaned || cleaned === "你" || cleaned === "玩家" || used.has(cleaned)) {
      return this.makeFallbackName(room);
    }
    return cleaned;
  }

  createPlayer({ nickname, room, socketId = null, color, avatarId, isBot = false }) {
    const availableColors = PLAYER_COLORS.filter((id) => !room.players.some((player) => player.color === id));
    const availableAvatars = PLAYER_AVATARS.map(({ id }) => id).filter((id) => !room.players.some((player) => player.avatarId === id));
    return {
      id: isBot ? `bot-${crypto.randomBytes(4).toString("hex")}` : crypto.randomUUID(),
      token: isBot ? null : crypto.randomBytes(16).toString("hex"),
      socketId,
      name: this.normalizePlayerName(nickname, room),
      color: availableColors.includes(color) ? color : availableColors[0],
      avatarId: availableAvatars.includes(avatarId) ? avatarId : availableAvatars[0],
      cash: INITIAL_CASH,
      stats: "0 地块 · 0 商铺",
      connected: true,
      isBot,
    };
  }

  createRoom({ nickname, avatarId, color, socketId }) {
    const code = this.makeRoomCode();
    const room = {
      code,
      playerCount: 4,
      maxPlayers: 4,
      hostId: null,
      phase: "waiting",
      aiDifficulty: "standard",
      players: [],
      game: null,
      updatedAt: Date.now(),
    };
    const host = this.createPlayer({ nickname, room, socketId, avatarId, color });
    room.hostId = host.id;
    room.players.push(host);
    this.rooms.set(code, room);
    return { room, player: host };
  }

  joinRoom({ code, nickname, avatarId, color, socketId }) {
    const room = this.get(code);
    if (!room) return { error: "没有找到这个房间。" };
    if (room.phase !== "waiting") return { error: "这局已经开始了。" };
    if (room.players.length >= (room.maxPlayers || 4)) return { error: "房间已经满员。" };

    const player = this.createPlayer({ nickname, room, socketId, avatarId, color });
    room.players.push(player);
    this.touch(room);
    return { room, player };
  }

  updatePlayerProfile({ room, playerId, avatarId, color }) {
    if (room.phase !== "waiting") return "游戏已开始，不能更换头像或颜色。";
    const player = room.players.find((item) => item.id === playerId && !item.isBot);
    if (!player) return "没有找到你的座位。";
    if (avatarId !== undefined && !PLAYER_AVATARS.some(({ id }) => id === avatarId)) return "请选择有效的头像。";
    if (color !== undefined && !PLAYER_COLORS.includes(color)) return "请选择有效的颜色。";

    if (color !== undefined && color !== player.color) {
      const occupants = room.players.filter((item) => item.id !== player.id && item.color === color);
      if (occupants.some((item) => !item.isBot)) return "这个颜色已被其他玩家选用了。";
      for (const bot of occupants) {
        const available = PLAYER_COLORS.filter((id) => id !== color && !room.players.some(
          (item) => item.id !== player.id && item.color === id,
        ));
        bot.color = available.includes(player.color) ? player.color : available[0];
      }
      player.color = color;
    }
    if (avatarId !== undefined && avatarId !== player.avatarId) {
      const avatarOccupants = room.players.filter((item) => item.id !== player.id && item.avatarId === avatarId);
      if (avatarOccupants.some((item) => !item.isBot)) return "这个头像已被其他玩家选用了。";
      for (const bot of avatarOccupants) {
        const available = PLAYER_AVATARS.map(({ id }) => id).filter((id) => id !== avatarId && !room.players.some(
          (item) => item.id !== player.id && item.avatarId === id,
        ));
        bot.avatarId = available.includes(player.avatarId) ? player.avatarId : available[0];
      }
      player.avatarId = avatarId;
    }
    this.touch(room);
    return null;
  }

  resumePlayer({ code, playerId, token, socketId }) {
    const room = this.get(code);
    if (!room || !playerId) return { error: "无法恢复房间。" };

    const player = room.players.find((item) => item.id === playerId && !item.isBot);
    if (!player) return { error: "没有找到原来的玩家。" };
    if (!token || player.token !== token) {
      return { error: "重连凭证无效。" };
    }

    const oldSocketId = player.socketId;
    clearTimeout(player.waitingTimer);
    delete player.waitingTimer;
    delete player.disconnectedAt;
    delete player.temporarilyManaged;
    player.socketId = socketId;
    player.connected = true;
    this.touch(room);
    return { room, player, oldSocketId };
  }

  leaveRoom({ code, playerId, socketId, disconnected = false, onExpiry }) {
    const room = this.get(code);
    if (!room) return { room: null, deleted: false };

    const player = room.players.find(
      (item) => (playerId && item.id === playerId) || (socketId && item.socketId === socketId),
    );
    if (!player || (socketId && player.socketId !== socketId)) return { room, deleted: false };

    if (room.phase === "waiting" && disconnected) {
      player.connected = false;
      player.socketId = null;
      player.disconnectedAt = Date.now();
      player.waitingTimer = setTimeout(() => {
        delete player.waitingTimer;
        if (this.get(code) !== room || room.phase !== "waiting" || player.connected) return;
        const result = this.leaveRoom({ code, playerId: player.id });
        onExpiry?.(result);
      }, WAITING_RECONNECT_MS);
      player.waitingTimer.unref?.();
      this.touch(room);
      return { room, deleted: false };
    }

    if (room.phase !== "waiting" && room.game) {
      if (!socketId || player.socketId === socketId) {
        player.connected = false;
        player.disconnectedAt = Date.now();
        player.socketId = null;
      }
      this.touch(room);
      return { room, deleted: false };
    }

    clearTimeout(player.waitingTimer);
    room.players = room.players.filter((item) => item.id !== player.id);
    if (!room.players.some((item) => !item.isBot)) {
      this.delete(room.code);
      return { room: null, deleted: true };
    }

    if (room.hostId === player.id) {
      room.hostId = room.players.find((item) => !item.isBot)?.id;
    }
    this.touch(room);
    return { room, deleted: false };
  }

  touch(room) {
    if (room) room.updatedAt = Date.now();
  }

  pruneExpired(now = Date.now(), ttlMs = ROOM_IDLE_TTL_MS) {
    let removed = 0;
    for (const [code, room] of this.rooms.entries()) {
      const anyConnected = room.players.some((p) => !p.isBot && p.connected);
      const age = now - (room.updatedAt || 0);
      if ((!anyConnected && age > 30 * 60 * 1000) || age > ttlMs) {
        this.delete(code);
        removed += 1;
      }
    }
    return removed;
  }
}

export function publicRoom(room) {
  return {
    code: room.code,
    playerCount: room.playerCount,
    maxPlayers: room.maxPlayers || 4,
    hostId: room.hostId,
    phase: room.phase,
    aiDifficulty: room.aiDifficulty ?? "standard",
    players: room.players.map((player) => ({
      id: player.id,
      name: player.name,
      color: player.color,
      avatarId: player.avatarId,
      cash: player.cash ?? INITIAL_CASH,
      stats: player.stats,
      connected: player.connected !== false,
      isBot: Boolean(player.isBot),
      aiPersonality: player.aiPersonality ?? null,
      aiPersonalityLabel: player.aiPersonalityLabel ?? null,
    })),
  };
}
