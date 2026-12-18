# SoryOS APT Pages deployment

This repository contains the GitHub Pages deployment workflow. The editable website source lives in `site/` in <https://github.com/SoryOS-org/soryos-apt> and is copied into the deployment artifact after the signed APT metadata is built.

To change the website, edit `SoryOS-org/soryos-apt/site/` (French and English pages, guides, CSS, and assets), push that change, then run `Publish SoryOS APT metadata to GitHub Pages` from this repository to deploy it with the desired package release tags.
