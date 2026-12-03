"""Kleine Farbinseln an die Nachbarfarbe anhängen (S2a): zu kleine Zusammenhangskomponenten verschwinden, große bleiben.

`smooth(triangles, labels, areas, min_area)` bekommt nur Dreiecksindizes (keine Positionen) – „Länge der gemeinsamen
Kante“ wird deshalb über die **Anzahl gemeinsamer Kanten** zwischen einer kleinen Komponente und jeder Nachbarfarbe
angenähert (bei ähnlich großen Dreiecken, wie nach `gltfpack`-Vereinfachung üblich, eine brauchbare Näherung für die
physische Grenzlänge). Alle Komponenten und ihre Nachbarfarben werden **einmal** aus den ursprünglichen Labels
bestimmt, erst danach werden alle Umfärbungen gleichzeitig angewandt – damit es nie mehr als eine Runde
Ketten-Effekt gibt (eine umgefärbte Mini-Insel kann in diesem Aufruf keine zweite mitreißen, und eine große Fläche
wird nie durch eine Kette kleiner Nachbarn aufgefressen).
"""
from __future__ import annotations


def _edge_key(a: int, b: int) -> tuple[int, int]:
    return (a, b) if a < b else (b, a)


def _triangle_adjacency(triangles: list[tuple[int, int, int]]) -> list[list[int]]:
    """Je Dreieck die Liste der Nachbar-Dreiecke, die eine Kante teilen."""
    edge_map: dict[tuple[int, int], list[int]] = {}
    for ti, (a, b, c) in enumerate(triangles):
        for e in (_edge_key(a, b), _edge_key(b, c), _edge_key(c, a)):
            edge_map.setdefault(e, []).append(ti)
    neighbors: list[list[int]] = [[] for _ in triangles]
    for tris in edge_map.values():
        if len(tris) == 2:
            t1, t2 = tris
            neighbors[t1].append(t2)
            neighbors[t2].append(t1)
    return neighbors


def _components(labels: list[int], neighbors: list[list[int]]) -> list[list[int]]:
    """Zusammenhangskomponenten gleicher Farbe (BFS über Kantennachbarschaft)."""
    n = len(labels)
    comp_id = [-1] * n
    comps: list[list[int]] = []
    for start in range(n):
        if comp_id[start] != -1:
            continue
        comp_index = len(comps)
        comp = [start]
        comp_id[start] = comp_index
        stack = [start]
        lbl = labels[start]
        while stack:
            cur = stack.pop()
            for nb in neighbors[cur]:
                if comp_id[nb] == -1 and labels[nb] == lbl:
                    comp_id[nb] = comp_index
                    comp.append(nb)
                    stack.append(nb)
        comps.append(comp)
    return comps


def smooth(triangles: list[tuple[int, int, int]], labels: list[int], areas: list[float],
           min_area: float) -> list[int]:
    """Komponenten unter `min_area` auf die Nachbarfarbe mit den meisten gemeinsamen Kanten umfärben; eine Runde."""
    if not triangles:
        return []
    neighbors = _triangle_adjacency(triangles)
    comps = _components(labels, neighbors)
    comp_area = [sum(areas[ti] for ti in comp) for comp in comps]

    new_labels = list(labels)
    for comp, area in zip(comps, comp_area):
        if area >= min_area:
            continue
        comp_set = set(comp)
        border_count: dict[int, int] = {}
        for ti in comp:
            for nb in neighbors[ti]:
                if nb not in comp_set:
                    nb_label = labels[nb]
                    border_count[nb_label] = border_count.get(nb_label, 0) + 1
        if not border_count:
            continue      # keine Nachbarn (z. B. die ganze Fläche ist eine einzige Komponente): Farbe bleibt
        best_label = max(border_count.items(), key=lambda kv: kv[1])[0]
        for ti in comp:
            new_labels[ti] = best_label
    return new_labels
