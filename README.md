# music-portfolio

> a rhythm game hobbyist making music.

A small, portfolio site for my music.

**Live site:** <https://kkura.space>

<img width="1890" height="1028" alt="image" src="https://github.com/user-attachments/assets/98ea03bb-34b2-40b5-b661-19ae4b628326" />

## Installing / Getting started

There is nothing to install. The pages load their song lists with `fetch`, which browsers block on `file://` URLs, so serve the folder over HTTP instead of double-clicking `index.html`:

```shell
git clone https://github.com/joshua-fonseca/music-portfolio.git
cd music-portfolio
python3 -m http.server 8000
```

Then open <http://localhost:8000>. Any static file server works in place of Python's.

### Initial configuration

To put your own music on the site, edit the CSV files in [`data/`](data/) and drop album art into `assets/images/`. The columns, the album art rules and the paste-a-YouTube-link shortcut are all explained in [`data/README.md`](data/README.md).

## Developing

### Built with

- HTML, CSS and vanilla JavaScript (ES modules). No framework, bundler or `package.json`
- [Cascadia Mono](https://github.com/microsoft/cascadia-code) (Light and Regular), self-hosted as `.woff2`
- [wasm-media-encoders](https://github.com/arseneyr/wasm-media-encoders) (LAME), self-hosted, for saving mp3 files

### Prerequisites

- A modern browser (the site uses ES modules and the `<dialog>` element)
- Any static file server, for example Python 3's `http.server`

### Setting up Dev

Clone the repo and start a server as shown in [Installing / Getting started](#installing--getting-started). Edit a file and refresh the page; there is nothing to compile.

```
index.html, about.html,
originals.html, remakes.html   the music pages
tools.html                     introduces the three tools below
fl-colourizer.html             recolours and renames FL Studio projects
thumbnail-maker.html           makes YouTube thumbnails
mp3-to-midi.html               cuts an mp3 or wav, then hands over to Songscription

css/styles.css                 site-wide styling and theme tokens
css/tools.css                  tools page, fl colourizer and shared tool controls
css/thumbnail.css              thumbnail maker only
css/mp3-to-midi.css            mp3 to midi only

js/shell.js                    shared navbar, footer, popups and theme
js/csv.js                      small CSV loader
js/youtube.js                  link parsing, thumbnails, YouTube lookups
js/originals.js, remakes.js,
js/favourites.js, sound.js     page logic
js/viewer-chrome.js            theme and full screen buttons, fl colourizer and thumbnail maker

js/fl-colourizer.js            fl colourizer page logic
js/flp.js, flp-model.js,
js/flp-recolour.js             reading and writing .flp files
js/playlist-view.js            the playlist viewer
js/colour-state.js             edited colours and names, undo and redo
js/colourpicker.js,
js/gradient.js, palette.js     colour picker and gradient builder

js/thumbnail.js                thumbnail maker page logic
js/recent-images.js            images kept in the browser for reuse
js/gem-scrollbar.js            scrollbar for the recent images

js/mp3-to-midi.js              mp3 to midi page logic: waveform, cutting, saving the clip
js/vendor/wasm-media-encoders/ the LAME mp3 encoder, loaded when an mp3 is saved

data/                          CSV content for each page
assets/                        fonts, images and the favicon
wireframes/                    the original design mockups
```

### Building

No build step. The files in the repo are the files that get served.

### Deploying / Publishing

Publish the repository root to any static host. GitHub Pages is enabled on this repository, and nothing in the project needs a server.

## Features

- **Originals page:** each song shows its BPM, length and genre, and is listed as complete or abandoned. Songs without album art get a clear placeholder
- **Remakes page:** pairs each remake with the original it is based on, with an optional "remade" date. A remake can be a YouTube link or an `.mp3` file
- **Favourites carousel:** on the about page, with a pause/play button and mouse and keyboard control
- **Paste-a-link favourites:** give a YouTube link and the title, artist and thumbnail are looked up for you. Anything you type in the CSV takes priority
- **Click-to-play videos:** YouTube videos show a thumbnail first and only load the player on click. If a video can't be played, a "watch on YouTube" link appears instead
- **Accessible by default:** skip link, labelled navigation, popups that trap focus and return it on close, and a notice for links that open in a new tab
- **FL colourizer:** recolours and renames the tracks, patterns, samples and automations of an FL Studio 24 or newer project, in any of its arrangements, then downloads a new copy. The original file is never changed
- **Thumbnail maker:** puts pixel text, an arrow and an icon over a background image, and exports a 1920 × 1080 `.jpg` or `.png`
- **MP3 to MIDI:** cut the part of an mp3 or wav you want in the browser and save it as an mp3 (128 to 320 kbps) or a wav (16 or 24-bit), then convert it on [Songscription](https://www.songscription.ai/), which opens in a window beside the page. All credit for the transcription goes to them; this site isn't affiliated with them
- **Tools run in the browser:** projects, images and songs are never uploaded by this site. For MP3 to MIDI, you give the clip to Songscription yourself. The tools need a desktop-sized window
- **Dark mode:** follows the system theme until you pick one with the toggle
- **Responsive navigation** with a mobile menu
- **Scraper-resistant contact:** the email address is assembled in JavaScript instead of being written in the HTML

## Configuration

There are no environment variables or config files. Everything is edited in place:

- **Songs:** `data/favourites.csv`, `data/originals.csv` and `data/remakes.csv` (see [`data/README.md`](data/README.md))
- **Album art:** image files in `assets/images/`, referenced by file name from the CSVs
- **Streaming links, GitHub link and contact address:** the `LINKS` and `EMAIL_PARTS` constants at the top of `js/shell.js`
- **Colours and spacing:** the theme tokens at the top of `css/styles.css`
- Website: <https://kkura.space>

## Contributing

This is a personal portfolio, so I'm not looking for code contributions. Bug reports and suggestions are welcome: please [open an issue](https://github.com/joshua-fonseca/music-portfolio/issues) describing what you saw.

You're free to fork the project as a starting point for your own site under the MIT license. If you do, please replace the personal content (name, links, songs and album art) with your own.

## Links

- Repository: <https://github.com/joshua-fonseca/music-portfolio>
- Issue tracker: <https://github.com/joshua-fonseca/music-portfolio/issues>
- Apple Music: <https://music.apple.com/kh/artist/kkura/1866697057>
- YouTube Music: <https://music.youtube.com/channel/UCB5h9HWq8Eqe_je_BqlwmBg>
- Spotify: <https://open.spotify.com/artist/2cuFqV91fw2pcqE7h6fljM>

## Licensing

The code in this project is licensed under the MIT license; see [`LICENSE`](LICENSE).

The Cascadia Mono font files in `assets/fonts/` are licensed under the SIL Open Font License, Version 1.1; see [`assets/fonts/OFL.txt`](assets/fonts/OFL.txt).

The mp3 encoder in `js/vendor/wasm-media-encoders/` is licensed under the MIT license and contains LAME, which is under the GNU Library General Public License; see [`LICENSE.txt`](js/vendor/wasm-media-encoders/LICENSE.txt).
