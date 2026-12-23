# Contributing

Thanks for helping. For anything larger than a small fix, open an issue first so we can agree on the approach.

## Set up

Follow the [quick start](README.md#quick-start), then make your change on a branch.

## Before you open a pull request

```sh
pnpm lint
pnpm typecheck
pnpm check:policy
pnpm test
```

`pnpm test` needs the Postgres and Redis containers from `pnpm stack:up`, and both addresses in your shell:

```sh
export DATABASE_URL=postgres://postgres:postgres@localhost:5432/citeladder
export REDIS_URL=redis://localhost:6379
```

- Add tests for what you change.
- Follow the [engineering guidelines](docs/engineering-guidelines.md). `check:policy` enforces some of them, such as no comments in code and no `useEffect`.
- For visible changes, follow the [design direction](docs/design/direction.md) and include a screenshot.
- Never commit secrets, real customer data or real brand names in sample data.

## Security problems

Don't open a public issue for a vulnerability. Use **Report a vulnerability** on the repository's Security tab. If you don't see that button, open an issue that says only that you have a security report, without any details.

By contributing, you agree that your work is released under the [MIT License](LICENSE).
