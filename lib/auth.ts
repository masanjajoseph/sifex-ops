import NextAuth, { type Session } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { springApiFetch } from "./spring-api";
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
          return null;
        }

        const result = await springApiFetch("/api/v2/auth/login", {
          method: "POST",
          body: JSON.stringify(validated.data),
        });
        if (result.status !== 200 || !result.data?.data?.userId) return null;
        const account = result.data.data;
        return {
          id: account.userId,
          email: account.email,
          role: account.roles[0] ?? null,
          branchId: account.branchId,
        };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.mfa = true;
        token.email = user.email;
        token.roleId = user.role;
        token.workspaceId = user.branchId;
        token.sessionId = crypto.randomUUID();
      }

      if (token.mfa !== true || !token.sub) return null;
      const { status, data: profile } = await springApiFetch("/api/v2/auth/profile", {
        user: { id: token.sub },
      });
      if (status !== 200 || profile?.id !== token.sub) return null;
      token.email = profile.email;
      token.name = profile.name;
      token.picture = profile.avatar;
      token.roles = profile.roles;
      token.permissions = profile.permissions;
      token.stations = profile.stations;
      token.branchId = profile.branchId;
      token.departmentId = profile.departmentId;
      token.status = profile.status;
      token.passwordResetRequired = profile.passwordResetRequired;
      token.positionName = profile.position;
      token.permissionsFetchedAt = Date.now();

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
