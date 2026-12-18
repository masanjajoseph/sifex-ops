import NextAuth, { type Session } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { PrismaAdapter } from "@auth/prisma-adapter";
import { prisma } from "@/lib/prisma";
import { verifyMfa } from "@/lib/staff-mfa";
import { compare } from "bcryptjs";
import { z } from "zod";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  code: z.string().regex(/^\d{6}$/),
});

const {
  handlers: nextHandlers,
  signIn,
  signOut,
  auth: nextAuthAuth,
} = NextAuth({
  secret: process.env.AUTH_SECRET,
  // Self-hosted deployments sit behind a reverse proxy that terminates TLS,
  // so Auth.js must trust the forwarded host or every auth request 500s.
  trustHost: true,
  adapter: PrismaAdapter(prisma),
  session: {
    strategy: "jwt",
    maxAge: 8 * 60 * 60,
  },
  pages: {
    signIn: "/login",
    error: "/auth/error",
  },
  providers: [
    Credentials({
      credentials: {
        email: { label: "Email", type: "email" },
        code: { label: "Authenticator code", type: "text" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        const validated = loginSchema.safeParse(credentials);
        if (!validated.success) {
          console.log("[auth] authorize: invalid credentials schema");
          return null;
        }

        const { email, password } = validated.data;

        const user = await prisma.user.findUnique({
          where: { email },
          select: {
            id: true,
            password: true,
            status: true,
            deletedAt: true,
            branchId: true,
            userRoles: {
              select: {
                role: { select: { code: true } },
              },
              take: 1,
            },
          },
        });

        if (!user || user.status !== "ACTIVE" || user.deletedAt) {
          console.log("[auth] authorize: user not found or disabled", email);
          return null;
        }

        const isValid = await compare(password, user.password);
        if (!isValid) {
          console.log("[auth] authorize: invalid password", email);
          return null;
        }

        if (!(await verifyMfa(user.id, validated.data.code))) return null;

        await prisma.user.update({
          where: { id: user.id },
          data: { lastLoginAt: new Date() },
        });

        console.log("[auth] authorize: success", user.id);

        return {
          id: user.id,
          email,
          role: user.userRoles[0]?.role.code ?? null,
          branchId: user.branchId,
        };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user, trigger }) {
      console.log("[auth] jwt callback start", { hasUser: !!user, trigger });

      if (user) {
        token.mfa = true;
        token.email = user.email;
        token.roleId = user.role;
        token.workspaceId = user.branchId;
        token.sessionId = crypto.randomUUID();
      }

      if (token.mfa !== true || !token.sub) return null;
      const dbUser = await prisma.user.findUnique({
        where: { id: token.sub as string },
        select: {
          email: true,
          firstName: true,
          lastName: true,
          avatar: true,
          branchId: true,
          departmentId: true,
          status: true,
          deletedAt: true,
          passwordResetRequired: true,
          position: { select: { name: true } },
          userRoles: {
            select: {
              role: {
                select: {
                  code: true,
                  rolePermissions: { select: { permission: { select: { code: true } } } },
                },
              },
            },
          },
          userStations: { select: { stationId: true } },
        },
      });
      if (!dbUser || dbUser.deletedAt || dbUser.status !== "ACTIVE") return null;
      const permSet = new Set<string>();
      for (const ur of dbUser.userRoles) {
        for (const rp of ur.role.rolePermissions) permSet.add(rp.permission.code);
      }
      token.email = dbUser.email;
      token.name = `${dbUser.firstName} ${dbUser.lastName}`.trim();
      token.picture = dbUser.avatar;
      token.roles = dbUser.userRoles.map((ur) => ur.role.code);
      token.permissions = Array.from(permSet);
      token.stations = dbUser.userStations.map((us) => us.stationId);
      token.branchId = dbUser.branchId;
      token.departmentId = dbUser.departmentId;
      token.status = dbUser.status;
      token.passwordResetRequired = dbUser.passwordResetRequired;
      token.positionName = dbUser.position?.name ?? null;
      token.permissionsFetchedAt = Date.now();

      console.log("[auth] jwt callback end");
      return token;
    },
    async session({ session, token }) {
      if (token) {
        session.user.id = token.sub as string;
        session.user.email = (token.email as string) ?? "";
        session.user.role = (token.roleId as string) ?? null;
        session.user.name = (token.name as string) ?? "";
        session.user.image = (token.picture as string | null) ?? null;
        session.user.roles = (token.roles as string[]) ?? [];
        session.user.permissions = (token.permissions as string[]) ?? [];
        session.user.stations = (token.stations as string[]) ?? [];
        session.user.branchId = (token.branchId as string | null) ?? null;
        session.user.departmentId = (token.departmentId as string | null) ?? null;
        session.user.status = (token.status as any) ?? "ACTIVE";
        session.user.passwordResetRequired = Boolean(token.passwordResetRequired);
        session.user.positionName = (token.positionName as string | null) ?? null;
      }
      return session;
    },
  },
});

export const handlers = nextHandlers;
export { signIn, signOut };

export async function auth(): Promise<Session | null> {
  return (await nextAuthAuth()) as Session | null;
}
