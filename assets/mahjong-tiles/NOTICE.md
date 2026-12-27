# Origin and license of the tile images

The 43 SVG files in `tiles/` were not drawn by this project. They are released
under the **GNU General Public License v3.0**; the full text is in
[LICENSE](LICENSE). The code of this project is under the MIT License, see
`LICENSE` in the root of the repository. The two are separate.

| Files | Origin | Changes |
|---|---|---|
| all 42 files except `back2.svg` | the [`simple_tiles`](https://github.com/WarL0ckNet/tile-art/tree/72bc9f6d29f86cf2c9f516462fb34121f8b82d5d/simple_tiles) folder of [WarL0ckNet/tile-art](https://github.com/WarL0ckNet/tile-art), GPL-3.0 | June 2026: `viewBox` and `preserveAspectRatio` added to the root `<svg>` element, so that the tiles scale. The drawings are unchanged: without these two attributes every file is identical to the upstream one |
| `back2.svg` | made from `back.svg` above | December 2026: the colour of the back is `#506b78` instead of `#ffba1e`, nothing else |

According to the upstream readme the drawings are based on raster icons from
<https://martinpersson.org>, vectorised by an unknown author and reworked
upstream. Martin Persson allows personal and commercial use of his icons on
condition that his page is linked.

Anybody who passes these images on, changed or not, has to follow the terms of
the GPL-3.0: include the full license text, keep the origin above, and state
what was changed.
