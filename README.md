# Esure Docs

The documentation source for the Esure project.

## Product definition

- [MVP specification](./MVP.md)
- [System architecture](./ARCHITECTURE.md)
- [Backend API contract](./API.md)
- [Scenario format](./SCENARIOS.md)
- [Issued asset payment lifecycle](./LIFECYCLE_ISSUED_ASSET_PAYMENT.md)
- [Clean-room Windows and Unix setup](./CLEAN_ROOM_SETUP.md)
- [Testnet safety checklist](./TESTNET_SAFETY_CHECKLIST.md)
- [Live Testnet smoke-run guide](./TESTNET_SMOKE_GUIDE.md)
- [Privacy and retention](./PRIVACY_AND_RETENTION.md)
- [Contributor backlog](./BACKLOG.md)

## Planned content

- Product overview and quick start
- Scenario authoring guide
- Frontend and backend integration guides
- API reference
- Soroban contract reference
- Architecture and security decisions
- Maintainer and contributor guides

## Status

- **Frontend**: Next.js, React, Tailwind CSS, Framer Motion.
- **Blockchain**: Stellar Smart Contracts (Soroban).
- **Package Manager**: pnpm.

## Repository Structure

This project is organized as a monorepo:

- [`apps/web`](apps/web/README.md): The main frontend application (Next.js). **Please read the [Frontend Guidelines](apps/web/README.md) regarding styles and components before contributing.**
- `contracts`: Smart contracts and blockchain logic.

## Backend Architecture (Axum)

The backend is built using **Rust** and the **Axum** web framework, following a clean and modular architecture designed for scalability and maintainability.

### Directory Overview

- `routes/` – API route definitions and versioned endpoints
- `handlers/` – Request handlers (controllers/business logic)
- `models/` – Data models and domain structures
- `utils/` – Shared helpers and utilities
- `config/` – Environment and configuration management
- `main.rs` – Application entry point and server bootstrap
- `lib.rs` – Central module exports

This separation of concerns allows the backend to scale independently, supports clean testing, and keeps business logic isolated from routing and infrastructure code.


## Getting Started

1. **Clone the repository**:

   ```bash
   git clone https://github.com/your-username/agora.git
   cd agora
   ```

2. **Install dependencies**:

   ```bash
   pnpm install
   ```

3. **Run the development server**:
   ```bash
   pnpm dev
   ```

## Design Resources

- [**Figma Design File**](https://www.figma.com/design/cpRUhrSlBVxGElm18Fa2Uh/Agora-event?node-id=0-1&t=qBlO0jnjQHQaHn2Z-1)
- [Mobile date, time, and currency behavior](docs/mobile-localization-currency-time.md)
- [Safe mobile support diagnostics](docs/mobile-support-diagnostics.md)
- [Mobile data storage and retention inventory](docs/mobile-data-storage-retention.md)
- [Mobile offline and cached-data behavior](docs/mobile-offline-behavior.md)

## Contributing

We welcome contributions from the community! To contribute:

1. **Fork the Project**.
2. **Create your Feature Branch** (`git checkout -b feature/AmazingFeature`).
3. **Commit your Changes** (`git commit -m 'Add some AmazingFeature'`).
4. **Push to the Branch** (`git push origin feature/AmazingFeature`).
5. **Open a Pull Request**.

Please ensure your code follows the existing style guidelines (see [Frontend Guidelines](apps/web/README.md) for web) and passes all linting checks (`pnpm lint`).

**If you find this project useful, please give it a star! ⭐️**

## License

Distributed under the MIT License. See [`LICENSE.md`](LICENSE.md) for more information.

---

© 2026 Agora. All rights reserved.
