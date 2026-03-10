import "fastify";

declare module "fastify" {
  interface FastifyRequest {
    auth?: {
      userId: bigint;
      organizationId: bigint;
      permissions: Set<string>;
    };
  }
}

