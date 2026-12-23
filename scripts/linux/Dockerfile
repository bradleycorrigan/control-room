# Fedora with what Control Room needs to build and run its checks. Used by
# `npm run gate:linux` on a Mac and by the Linux check on GitHub, so both run
# the same thing. The dnf line matches the README's Fedora steps, plus a
# pretend screen (Xvfb) and the libraries a desktop already has.
FROM fedora:latest
RUN dnf install -y --setopt=install_weak_deps=False \
      nodejs npm git tmux python3 make gcc-c++ \
      procps-ng lsof which diffutils findutils tar glibc-langpack-en \
      xorg-x11-server-Xvfb xorg-x11-xauth dbus-x11 \
      gtk3 nss alsa-lib mesa-libgbm mesa-dri-drivers libXtst libXScrnSaver \
      libsecret libnotify at-spi2-core google-noto-sans-fonts google-noto-sans-mono-fonts \
    && dnf clean all
RUN useradd -m app && mkdir /app && chown app /app
# A stand-in for Claude Code that starts and waits, and a rules file for
# everyone, which the checks expect any computer to have.
RUN printf '#!/bin/sh\n[ "$1" = --version ] && echo "2.1.274 (Claude Code)" && exit\nexec sleep infinity\n' > /usr/local/bin/claude \
    && chmod 755 /usr/local/bin/claude \
    && mkdir -p /home/app/.claude && echo '# My rules' > /home/app/.claude/CLAUDE.md \
    && chown -R app /home/app/.claude
USER app
WORKDIR /app
# Containers don't allow the browser sandbox. Only these checks run without it.
ENV ELECTRON_DISABLE_SANDBOX=1 LANG=en_US.UTF-8
COPY --chown=app package.json package-lock.json electron-builder.yml ./
COPY --chown=app scripts/fix-pty-helper.mjs scripts/
# Electron fetches its program on first use; the checks would all start that at once.
RUN npm ci && npx install-electron --no
COPY --chown=app . .
CMD ["xvfb-run", "-a", "-s", "-screen 0 1600x1100x24", "npm", "run", "gate"]
