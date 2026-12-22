# Dependency Update Triage Policy

## Overview
This document describes the process for updating dependencies in the Esure monorepo. The goal is to ensure security updates, maintain compatibility, and provide clear ownership while keeping changes bounded and compatible with the Testnet-only scope.

## Process

1. **Identify Update**
   - Security vulnerabilities, critical bug fixes, or required version updates are identified via Dependabot alerts, internal audit, or external reports.
   - The update must target a specific package version in the `package.json` or `package-lock.json`.

2. **Assess Impact**
   - Run the full test suite (`npm run check`) in all workspaces.
   - Verify that the change does not break existing functionality or violate the Testnet-only policy.
   - Verify compatibility with current TypeScript and runtime versions.

3. **Owner Review**
   - The owner of the affected package (as indicated in `CONTRIBUTING.md`) must review the proposed change.
   - If the change is low‑risk (e.g., patch version), the owner may approve directly.
   - For major version bumps, additional stakeholder review may be required.

4. **Lockfile Management**
   - Use `npm ci` to ensure deterministic installation.
   - Commit the updated `package-lock.json` along with the version bump.
   - Do not modify `package.json` without a corresponding version bump.

5. **Automation (Optional)**
   - Automated dependency updates via Dependabot may be used, but human review and verification are required before merging.

6. **Documentation**
   - Document the update in `DEPENDENCY_UPDATE_POLICY.md` if new procedures are introduced.
   - Record the issue reference (e.g., `#581`) in the PR description.

## Acceptance Criteria
- Security updates are documented and reviewed.
- Lockfile is updated via `npm ci`.
- Compatibility is verified by running the full test suite.
- Owner review is recorded (e.g., via PR approval).
- Changes are bounded to the scope of the issue and do not introduce unrelated modifications.