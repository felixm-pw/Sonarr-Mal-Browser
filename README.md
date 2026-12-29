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

Linux only.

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

## Update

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
