# Sonarr MAL Browser

Browse anime by season, MyAnimeList style, and add shows without leaving Sonarr.

![MAL Browser in Sonarr](screenshot.png)

## Features

- Browse any season, past or upcoming
- See what's airing, what's finished and how many episodes are out
- Filter by type, genre or title, and sort by popularity, score or date
- Add a show using Sonarr's own add dialog
- See which shows are already in your library

## Install

Linux only. Using Docker? See [Docker](#docker).

```sh
cd /tmp
git clone https://github.com/felixm-pw/Sonarr-Mal-Browser.git
cd Sonarr-Mal-Browser
chmod +x install.sh
sudo ./install.sh
sudo systemctl restart sonarr
```

Refresh Sonarr in your browser and open **MAL Browser** in the side menu.

If the installer can't find Sonarr, give it the folder: `sudo ./install.sh /path/to/Sonarr`

## Docker

Works with the LinuxServer and hotio images. The container installs MAL Browser each time it starts, so it stays installed when you update Sonarr.

Clone this repo next to your `docker-compose.yml`:

```sh
git clone https://github.com/felixm-pw/Sonarr-Mal-Browser.git
```

Add two lines to the `volumes` of your Sonarr service.

LinuxServer (`lscr.io/linuxserver/sonarr`):

```yaml
      - ./Sonarr-Mal-Browser/mal-browser.js:/mal-browser.js:ro
      - ./Sonarr-Mal-Browser/install.sh:/custom-cont-init.d/mal-browser:ro
```

hotio (`ghcr.io/hotio/sonarr`):

```yaml
      - ./Sonarr-Mal-Browser/mal-browser.js:/mal-browser.js:ro
      - ./Sonarr-Mal-Browser/install.sh:/etc/cont-init.d/99-mal-browser:ro
```

Then run `docker compose up -d` and refresh Sonarr in your browser.

- **Update MAL Browser:** run `git pull` in the `Sonarr-Mal-Browser` folder, then `docker compose up -d --force-recreate sonarr`, using your service's name.
- **Uninstall:** remove the two lines, then run `docker compose up -d`.

## Update

For Docker, see [above](#docker).

Sonarr updates remove MAL Browser. Run this after a Sonarr update, or to get the latest version:

```sh
cd /tmp
rm -rf Sonarr-Mal-Browser
git clone https://github.com/felixm-pw/Sonarr-Mal-Browser.git
cd Sonarr-Mal-Browser
chmod +x install.sh
sudo ./install.sh
sudo systemctl restart sonarr
```

## Uninstall

For Docker, see [above](#docker).

From the `Sonarr-Mal-Browser` folder:

```sh
chmod +x uninstall.sh
sudo ./uninstall.sh
sudo systemctl restart sonarr
```

## Good to know

- Adding a show adds the whole series. Pick which seasons to monitor in the add dialog.
- Some upcoming shows aren't on TVDB yet, so they can't be matched.
- Scores and episode counts come from [AniList](https://anilist.co). Episode counts follow the broadcast schedule.

Not affiliated with Sonarr, MyAnimeList or AniList.
