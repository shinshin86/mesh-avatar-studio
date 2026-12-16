---
"mesh-avatar": patch
---

Speed up avatars with optional arms: the arm frame is now checked against its inputs without allocating an array for every base vertex, and the shoulder and elbow points are built as arrays of doubles, so the per-vertex head and body transforms stay fast. The deformation is unchanged.
