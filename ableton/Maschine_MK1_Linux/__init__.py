from .maschine_mk1 import MaschineMK1Linux


def create_instance(c_instance):
    return MaschineMK1Linux(c_instance)
