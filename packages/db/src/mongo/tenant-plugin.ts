import type { Schema } from 'mongoose';

const READ_HOOKS = ['find', 'findOne', 'findOneAndUpdate', 'countDocuments', 'updateMany', 'deleteMany'] as const;

/**
 * Enforces mandatory tenantId predicate on Mongoose queries (defense-in-depth alongside ESR indexes).
 */
export function tenantScopePlugin(schema: Schema): void {
  for (const hook of READ_HOOKS) {
    schema.pre(hook, function (next) {
      const filter = this.getFilter() as Record<string, unknown>;
      if (typeof filter.tenantId !== 'string' || filter.tenantId.length === 0) {
        next(new Error(`Mongo query on ${hook} missing mandatory tenantId filter`));
        return;
      }
      next();
    });
  }
}
