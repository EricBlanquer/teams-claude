#!/usr/bin/env python3
"""Take over a Teams terminal session that terminal_server.py detaches, and run it in this terminal."""

import argparse
import fcntl
import os
import select
import socket
import signal
import struct
import sys
import termios
import tty


HANDOVER = b"terminal"
READY = b"ready"
GO = b"go"
HANDOVER_TIMEOUT = 10
READ_SIZE = 65536
MAX_PENDING = 1024 * 1024
WINDOW_SIZE = struct.Struct("HHHH")


def window_size(fd):
    return fcntl.ioctl(fd, termios.TIOCGWINSZ, bytes(WINDOW_SIZE.size))


def resize(master, size):
    fcntl.ioctl(master, termios.TIOCSWINSZ, size)


def redraw(master, size):
    if window_size(master) == size:
        rows, cols, width, height = WINDOW_SIZE.unpack(size)
        resize(master, WINDOW_SIZE.pack(rows - 1 if rows > 1 else rows + 1, cols, width, height))
    resize(master, size)


def take_over(path):
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as connection:
        connection.settimeout(HANDOVER_TIMEOUT)
        connection.connect(path)
        message, fds, _, _ = socket.recv_fds(connection, len(HANDOVER), 1, socket.MSG_WAITALL)
        if message != HANDOVER or len(fds) != 1:
            for fd in fds:
                os.close(fd)
            raise ConnectionError("the terminal session was not handed over")
        master = fds[0]
        try:
            connection.sendall(READY)
            if connection.recv(len(GO), socket.MSG_WAITALL) != GO:
                raise ConnectionError("the terminal session stayed in Teams")
        except Exception:
            os.close(master)
            raise
        return master


def read_available(fd):
    try:
        return os.read(fd, READ_SIZE)
    except BlockingIOError:
        return None
    except OSError:
        return b""


def write_available(fd, pending):
    try:
        return pending[os.write(fd, pending):]
    except BlockingIOError:
        return pending


def relay(master, terminal_input, terminal_output):
    to_terminal = to_session = b""
    session_ended = False
    while not session_ended or to_terminal:
        readers = [fd for fd, room in ((master, not session_ended and len(to_terminal) < MAX_PENDING),
                                       (terminal_input, len(to_session) < MAX_PENDING)) if room]
        writers = [fd for fd, pending in ((terminal_output, to_terminal), (master, to_session)) if pending]
        readable, writable, _ = select.select(readers, writers, [])
        if master in readable:
            data = read_available(master)
            session_ended = data == b""
            to_terminal += data or b""
        if terminal_input in readable:
            data = read_available(terminal_input)
            if data == b"":
                return
            to_session += data or b""
        if terminal_output in writable:
            to_terminal = write_available(terminal_output, to_terminal)
        if master in writable:
            to_session = write_available(master, to_session)


def run(master, terminal_input, terminal_output):
    attributes = termios.tcgetattr(terminal_input)
    blocking = [os.get_blocking(fd) for fd in (terminal_input, terminal_output)]
    tty.setraw(terminal_input)
    try:
        for fd in (master, terminal_input, terminal_output):
            os.set_blocking(fd, False)
        signal.signal(signal.SIGWINCH, lambda *_: resize(master, window_size(terminal_output)))
        redraw(master, window_size(terminal_output))
        relay(master, terminal_input, terminal_output)
    finally:
        signal.signal(signal.SIGWINCH, signal.SIG_DFL)
        for fd, was_blocking in zip((terminal_input, terminal_output), blocking):
            os.set_blocking(fd, was_blocking)
        termios.tcsetattr(terminal_input, termios.TCSADRAIN, attributes)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("socket", help="socket on which terminal_server.py hands the session over")
    arguments = parser.parse_args(argv)
    try:
        master = take_over(arguments.socket)
    except OSError as error:
        sys.exit(f"teams-claude: the terminal session could not be detached: {error}")
    run(master, sys.stdin.fileno(), sys.stdout.fileno())


if __name__ == "__main__":
    main()
