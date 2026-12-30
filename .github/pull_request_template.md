## Summary

<!-- Describe what this PR changes and why. Link any related issue(s). -->

## Type of Change

- [ ] Bug fix (non-breaking change addressing an issue)
- [ ] New feature (non-breaking change adding functionality)
- [ ] Breaking change (fix or feature that changes existing contracts/behavior)
- [ ] Infrastructure / CI/CD / DevSecOps change
- [ ] Documentation update

## Security & Multi-Tenancy Checklist

- [ ] All PostgreSQL queries run within `withTenantTransaction` (RLS enforced) or explicitly documented `SECURITY DEFINER` helpers
- [ ] All MongoDB queries filter by `tenantId` (`tenantScopePlugin` compliant)
- [ ] No secrets, tokens, or PII committed or logged
- [ ] Input validation and RFC 9457 Problem Details error handling preserved

## Verification

- [ ] `npm run format:check`
- [ ] `npm run lint`
- [ ] `npm run typecheck`
- [ ] `npm run build`
- [ ] `npm run test:unit && npm run test:ai-evals`
- [ ] `npm run test:all` / `npm run test:e2e` (if DB/UI/API behavior changed)
