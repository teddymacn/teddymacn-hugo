## Hugo Source Repo of Teddy in the Loop

This site is powered by [hugo](https://gohugo.io/), any changes auto-publish to github-pages.

### Commands

```bash
# create a new blog
hugo new content blogs/new-blog.md

# run hugo server (Hugo 0.156.0)
hugo server

# production build (matches the GitHub Pages workflow)
hugo --gc -b https://teddyma.cn/
```

### Authoring posts

See [docs/authoring.md](docs/authoring.md) for the D7 stream formats (`text`, `image`, `video`, `interactive`), frontmatter fields, page-bundle vs `static/` media, and the `image`, `gallery`, `video`, and sandboxed `embed` shortcodes.

See [docs/orca-workflow.md](docs/orca-workflow.md) for the tiered `smoke`/`full` visual QA harness (`tools/qa/visual-qa.mjs`) and the Orca worker handoff/follow-up conventions.
